import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from './useLocation';

export const AUTO_SYNC_INTERVAL_MS = 60_000;

/**
 * Runs a 60-second visibility-aware refresh loop paired with fresh geolocation lookup.
 * Pauses timers when the tab is hidden, resumes on visibility, and degrades gracefully if GPS is denied.
 */
export function useAutoSyncWithLocation({
  enabled = true,
  intervalMs = AUTO_SYNC_INTERVAL_MS,
  onRefresh,
} = {}) {
  const location = useLocation({ autoStart: enabled });
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [syncing, setSyncing] = useState(false);

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const forceRefreshRef = useRef(location.forceRefresh);
  forceRefreshRef.current = location.forceRefresh;

  const inFlightRef = useRef(false);
  const lastRunMsRef = useRef(Date.now());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncNow = useCallback(async ({ refreshData = true } = {}) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    lastRunMsRef.current = Date.now();
    if (mountedRef.current) setSyncing(true);

    try {
      await Promise.allSettled([
        refreshData && onRefreshRef.current ? Promise.resolve(onRefreshRef.current()) : Promise.resolve(),
        forceRefreshRef.current ? Promise.resolve(forceRefreshRef.current()) : Promise.resolve(),
      ]);
      if (mountedRef.current) {
        setLastSyncedAt(new Date());
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setSyncing(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;

    let timerId = null;

    const clearTimer = () => {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
    };

    const startTimer = () => {
      clearTimer();
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      timerId = setInterval(() => {
        syncNow({ refreshData: true });
      }, intervalMs);
    };

    startTimer();

    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'hidden') {
        clearTimer();
      } else {
        const elapsed = Date.now() - lastRunMsRef.current;
        if (elapsed >= intervalMs) {
          syncNow({ refreshData: true });
        }
        startTimer();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      clearTimer();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [enabled, intervalMs, syncNow]);

  return {
    syncNow,
    syncing,
    lastSyncedAt,
    setLastSyncedAt,
    location,
  };
}
