import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  ShieldAlert,
} from 'lucide-react';
import {
  getManagerQr,
  getOrgs,
  pauseManagerQr,
  regenerateManagerQr,
  resumeManagerQr,
} from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { CircularProgress } from '../../components/CircularProgress';
import { Footer } from '../../components/Footer';
import { LiveBadge } from '../../components/LiveBadge';
import { Navbar } from '../../components/Navbar';
import { useWakeLock } from '../../hooks/useWakeLock';
import { getStaffNavLinks } from './OrgCounterPage';

function getRetryDelayMs(attempt) {
  return Math.min(30000, 1000 * 2 ** attempt);
}

export function OrgEntranceQrPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [branchInfo, setBranchInfo] = useState(null);
  const [qrState, setQrState] = useState(null); // { qr_token, expires_in, expiresAt, enabled }
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reconnecting, setReconnecting] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [actionBusy, setActionBusy] = useState('');
  const [actionError, setActionError] = useState('');
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);

  const kioskRef = useRef(null);
  const refreshTimerRef = useRef(null);
  const retryTimerRef = useRef(null);
  const retryAttemptRef = useRef(0);
  const mountedRef = useRef(true);

  const fullscreenSupported =
    typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);

  useWakeLock(true);

  const clearScheduledTimers = useCallback(() => {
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
      clearScheduledTimers();
    };
  }, [clearScheduledTimers]);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  useEffect(() => {
    let active = true;
    getOrgs()
      .then((list) => {
        if (active && Array.isArray(list) && list.length > 0) {
          setBranchInfo(list[0]);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const applyQrResponse = useCallback(
    (res, scheduleNextFn) => {
      const rotatesEvery = Math.max(10, Number(res.rotates_every || res.expires_in) || 30);
      const expiresIn = Math.max(10, Number(res.expires_in) || rotatesEvery);
      const expiresAt = Date.now() + expiresIn * 1000;
      retryAttemptRef.current = 0;

      setQrState({
        qr_token: res.qr_token,
        expires_in: rotatesEvery,
        expiresAt,
        enabled: res.enabled !== false,
      });
      setSecondsLeft(expiresIn);
      setReconnecting(false);
      setLoading(false);

      const refreshDelayMs = Math.max(2000, (expiresIn - 5) * 1000);
      refreshTimerRef.current = setTimeout(scheduleNextFn, refreshDelayMs);
    },
    []
  );

  const fetchQr = useCallback(async () => {
    if (!mountedRef.current) return;
    clearScheduledTimers();
    try {
      const res = await getManagerQr(user?.org_id);
      if (!mountedRef.current) return;
      applyQrResponse(res, fetchQr);
    } catch (err) {
      if (!mountedRef.current) return;
      setLoading(false);
      setReconnecting(true);
      const delayMs = getRetryDelayMs(retryAttemptRef.current);
      retryAttemptRef.current += 1;
      retryTimerRef.current = setTimeout(fetchQr, delayMs);
    }
  }, [applyQrResponse, clearScheduledTimers, user?.org_id]);

  useEffect(() => {
    setLoading(true);
    fetchQr();
    return () => clearScheduledTimers();
  }, [fetchQr, clearScheduledTimers]);

  useEffect(() => {
    if (!qrState?.expiresAt) return undefined;
    const tick = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((qrState.expiresAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
    }, 1000);
    return () => clearInterval(tick);
  }, [qrState?.expiresAt]);

  const handlePauseOrResume = async () => {
    if (actionBusy) return;
    const currentlyEnabled = qrState?.enabled !== false;
    setActionBusy(currentlyEnabled ? 'pause' : 'resume');
    setActionError('');
    try {
      if (currentlyEnabled) {
        await pauseManagerQr();
      } else {
        await resumeManagerQr();
      }
      await fetchQr();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Could not update QR status.'));
    } finally {
      setActionBusy('');
    }
  };

  const handleConfirmRegenerate = async () => {
    if (actionBusy) return;
    setActionBusy('regenerate');
    setActionError('');
    try {
      clearScheduledTimers();
      const res = await regenerateManagerQr(user?.org_id);
      if (mountedRef.current) {
        applyQrResponse(res, fetchQr);
      }
      setConfirmRegenerate(false);
    } catch (err) {
      setActionError(getErrorMessage(err, 'Could not regenerate entrance QR.'));
    } finally {
      setActionBusy('');
    }
  };

  const handleToggleFullscreen = async () => {
    if (!fullscreenSupported) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (kioskRef.current?.requestFullscreen) {
        await kioskRef.current.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejection
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/staff', { replace: true });
  };

  const isEnabled = qrState?.enabled !== false;
  const isOverdue = Boolean(qrState && secondsLeft <= 0);

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      <Navbar
        user={user}
        onLogout={handleLogout}
        subtitle="QueueSmart Manager"
        desktop
        navLinks={getStaffNavLinks(user?.role)}
      />

      <main
        ref={kioskRef}
        className="flex-1 w-full max-w-[1280px] mx-auto px-lg sm:px-xl py-lg sm:py-xl flex flex-col items-center justify-between gap-lg bg-background"
      >
        <header className="w-full flex flex-wrap items-center justify-between gap-md">
          <div className="flex flex-col">
            <h1 className="font-headline text-headline-md text-on-surface">
              {branchInfo?.name || 'Entrance QR Display'}
            </h1>
            <span className="font-body text-body-md text-muted">
              Rotating entrance QR · Rotates every 30s
              {branchInfo
                ? ` · ${branchInfo.radius_m ?? 25}m verified band (${Number(branchInfo.lat).toFixed(4)}, ${Number(branchInfo.lng).toFixed(4)})`
                : ''}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-sm">
            {reconnecting ? (
              <span
                role="status"
                className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-surface border border-warning/40 text-warning font-label text-label-md"
              >
                <span className="w-2.5 h-2.5 rounded-full bg-warning animate-pulse" />
                <span>Reconnecting...</span>
              </span>
            ) : !isEnabled ? (
              <span
                role="status"
                className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-warning/15 border border-warning/40 text-warning font-label text-label-md"
              >
                Paused by Manager
              </span>
            ) : (
              <LiveBadge large ariaLabel="Live QR rotation active" />
            )}

            <button
              type="button"
              onClick={handlePauseOrResume}
              disabled={Boolean(actionBusy)}
              className={`inline-flex items-center gap-xs h-[40px] px-md rounded-md border font-label text-label-md disabled:opacity-50 ${
                !isEnabled
                  ? 'bg-primary text-on-primary border-primary'
                  : 'bg-surface border-border text-on-surface hover:bg-background'
              }`}
            >
              {isEnabled ? (
                <>
                  <Pause className="w-4 h-4" aria-hidden="true" />
                  <span>{actionBusy === 'pause' ? 'Pausing...' : 'Pause'}</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" aria-hidden="true" />
                  <span>{actionBusy === 'resume' ? 'Resuming...' : 'Resume'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setConfirmRegenerate(true)}
              disabled={Boolean(actionBusy)}
              className="inline-flex items-center gap-xs h-[40px] px-md rounded-md border border-danger/40 bg-surface text-danger font-label text-label-md hover:bg-danger/10 disabled:opacity-50"
            >
              <RotateCw className="w-4 h-4" aria-hidden="true" />
              <span>Regenerate</span>
            </button>

            {fullscreenSupported && (
              <button
                type="button"
                onClick={handleToggleFullscreen}
                className="inline-flex items-center gap-xs h-[40px] px-md rounded-md bg-surface border border-border text-on-surface font-label text-label-md hover:bg-background"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-4 h-4" aria-hidden="true" />
                    <span>Exit fullscreen</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-4 h-4" aria-hidden="true" />
                    <span>Fullscreen</span>
                  </>
                )}
              </button>
            )}
          </div>
        </header>

        {actionError && (
          <AlertBanner variant="error" title="QR control error" message={actionError} className="w-full max-w-lg" />
        )}

        <section aria-label="Entrance check-in QR code" className="my-auto w-full max-w-lg">
          <article className="bg-surface border border-border rounded-lg p-xl sm:p-2xl shadow-sm flex flex-col items-center text-center gap-lg">
            <h2 className="font-display text-display-lg-mobile sm:text-display-lg text-on-surface">
              Scan to check in
            </h2>

            {loading ? (
              <div className="w-[296px] h-[296px] rounded-lg bg-background border border-border animate-pulse" />
            ) : !isEnabled ? (
              <div className="w-full py-xl px-lg rounded-lg border border-warning/40 bg-warning/10 flex flex-col items-center gap-sm">
                <ShieldAlert className="w-10 h-10 text-warning" aria-hidden="true" />
                <p className="font-title text-title-md text-on-surface">Entrance QR is paused</p>
                <p className="font-body text-body-md text-muted">
                  New check-ins are paused. Click Resume above when ready to accept visitors.
                </p>
              </div>
            ) : qrState?.qr_token ? (
              <>
                <div className="p-lg bg-surface border-2 border-primary rounded-lg">
                  <QRCodeSVG
                    value={qrState.qr_token}
                    size={248}
                    level="M"
                    bgColor="#FFFFFF"
                    fgColor="#0F172A"
                  />
                </div>

                <div className="flex items-center gap-lg">
                  <CircularProgress
                    progress={secondsLeft / (qrState.expires_in || 30)}
                    strokeColor={secondsLeft <= 5 ? '#A56A07' : '#1D4ED8'}
                    size={80}
                    radius={34}
                    strokeWidth={6}
                  >
                    <span className="font-label text-label-lg text-on-surface tabular-nums">
                      {secondsLeft}s
                    </span>
                  </CircularProgress>

                  <div className="text-left flex flex-col gap-xs">
                    <p className="font-headline text-headline-md text-on-surface tabular-nums">
                      {isOverdue
                        ? 'Rotating code (grace active)...'
                        : `Refreshes in ${secondsLeft}s`}
                    </p>
                    <p className="font-body text-body-md text-muted">
                      {reconnecting
                        ? 'Refresh failed — retrying while grace window is active.'
                        : 'Stateless rotating code. Visitors scan live inside QueueSmart.'}
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <div className="w-full flex flex-col items-center gap-md py-lg">
                <AlertBanner
                  variant="warning"
                  title="Reconnecting..."
                  message="The entrance QR expired and the connection is retrying."
                  className="w-full text-left"
                />
                <button
                  type="button"
                  onClick={fetchQr}
                  className="inline-flex items-center gap-xs h-[44px] px-lg rounded-md bg-primary text-on-primary font-label text-label-md"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>Retry now</span>
                </button>
              </div>
            )}
          </article>
        </section>

        <footer className="text-center">
          <p className="font-body text-body-md text-muted">
            Visitors scan this live display inside QueueSmart.
          </p>
        </footer>
      </main>

      {/* Regenerate Confirm Dialog */}
      {confirmRegenerate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="regen-confirm-title"
          className="fixed inset-0 z-50 bg-on-surface/50 flex items-center justify-center p-md"
        >
          <div className="w-full max-w-md bg-surface border border-border rounded-lg p-lg shadow-xl flex flex-col gap-md">
            <h2 id="regen-confirm-title" className="font-title text-title-md text-on-surface">
              Regenerate entrance QR?
            </h2>
            <p className="font-body text-body-md text-muted">
              This immediately invalidates all currently displayed entrance and counter QR codes and rotates to a new version.
            </p>
            <div className="flex items-center justify-end gap-sm">
              <button
                type="button"
                onClick={() => setConfirmRegenerate(false)}
                disabled={actionBusy === 'regenerate'}
                className="h-[40px] px-md rounded-md border border-border font-label text-label-md text-on-surface"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRegenerate}
                disabled={actionBusy === 'regenerate'}
                className="h-[40px] px-lg rounded-md bg-danger text-on-primary font-label text-label-md hover:opacity-95 disabled:opacity-50"
              >
                {actionBusy === 'regenerate' ? 'Regenerating...' : 'Confirm Regenerate'}
              </button>
            </div>
          </div>
        </div>
      )}

      {!isFullscreen && <Footer />}
    </div>
  );
}
