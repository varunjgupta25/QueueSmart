import { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { getCounterQr } from '../api';
import { SkeletonBox } from './Skeletons';

function getRetryDelayMs(attempt) {
  return Math.min(30000, 5000 * Math.max(1, 2 ** attempt));
}

export function CounterQrCard({ counterId }) {
  const [qrState, setQrState] = useState(null); // { qr_token, expiresAt, enabled, rotates_every }
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshFailed, setRefreshFailed] = useState(false);

  const mountedRef = useRef(true);
  const refreshTimerRef = useRef(null);
  const retryTimerRef = useRef(null);
  const retryAttemptRef = useRef(0);

  const clearTimers = useCallback(() => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
    };
  }, [clearTimers]);

  const fetchQr = useCallback(
    async (id) => {
      if (!id || !mountedRef.current) return;
      clearTimers();
      try {
        const res = await getCounterQr(id);
        if (!mountedRef.current) return;

        const rotatesEvery = Math.max(10, Number(res.rotates_every || res.expires_in) || 30);
        const expiresIn = Math.max(10, Number(res.expires_in) || rotatesEvery);
        const expiresAt = Date.now() + expiresIn * 1000;
        retryAttemptRef.current = 0;

        setQrState({
          qr_token: res.qr_token,
          expiresAt,
          enabled: res.enabled !== false,
          rotates_every: rotatesEvery,
        });
        setSecondsLeft(expiresIn);
        setRefreshFailed(false);
        setLoading(false);

        const refreshDelayMs = Math.max(5500, (expiresIn - 5) * 1000);
        refreshTimerRef.current = setTimeout(() => {
          fetchQr(id);
        }, refreshDelayMs);
      } catch {
        if (!mountedRef.current) return;
        setLoading(false);
        setRefreshFailed(true);
        const delayMs = getRetryDelayMs(retryAttemptRef.current);
        retryAttemptRef.current += 1;
        retryTimerRef.current = setTimeout(() => {
          fetchQr(id);
        }, delayMs);
      }
    },
    [clearTimers]
  );

  useEffect(() => {
    if (!counterId) {
      clearTimers();
      setQrState(null);
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    setQrState(null);
    setRefreshFailed(false);
    retryAttemptRef.current = 0;
    fetchQr(counterId);
    return () => clearTimers();
  }, [counterId, fetchQr, clearTimers]);

  useEffect(() => {
    if (!qrState?.expiresAt) return undefined;
    const tick = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((qrState.expiresAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
    }, 1000);
    return () => clearInterval(tick);
  }, [qrState?.expiresAt]);

  if (!counterId) return null;

  const isExpired = qrState?.expiresAt ? Date.now() >= qrState.expiresAt : false;
  const isPaused = qrState?.enabled === false;
  const showReconnecting = refreshFailed && (!qrState?.qr_token || isExpired);

  return (
    <aside
      aria-label="Counter walk-in check-in QR"
      className="bg-surface border border-border rounded-lg p-md shadow-sm flex flex-col items-center text-center gap-sm"
    >
      <div className="w-full flex items-center justify-between gap-xs">
        <span className="font-label text-label-md text-on-surface">Counter QR</span>
        {qrState && !isPaused && !showReconnecting && (
          <span className="font-label text-xs text-primary tabular-nums">
            {secondsLeft}s
          </span>
        )}
      </div>

      {loading ? (
        <SkeletonBox className="w-[168px] h-[168px] rounded-md" />
      ) : isPaused ? (
        <div className="w-[168px] h-[168px] rounded-md border border-warning/40 bg-warning/10 p-md flex flex-col items-center justify-center">
          <p className="font-label text-label-md text-warning">QR paused by manager</p>
        </div>
      ) : showReconnecting ? (
        <div className="w-[168px] h-[168px] rounded-md border border-border bg-background p-md flex flex-col items-center justify-center">
          <p className="font-label text-label-md text-muted">Reconnecting</p>
        </div>
      ) : qrState?.qr_token ? (
        <div className="bg-white p-xs rounded-md border border-border">
          <QRCodeSVG
            value={qrState.qr_token}
            size={156}
            bgColor="#FFFFFF"
            fgColor="#1D4ED8"
            level="M"
          />
        </div>
      ) : null}

      <p className="font-body text-xs text-muted">
        Walk-in customers can scan directly at this counter. Rotates every 30s.
      </p>
    </aside>
  );
}
