import { useEffect, useRef } from 'react';

/**
 * Keeps the screen awake while the user holds an active queue token.
 * Feature-detected and silent when unsupported.
 */
export function useWakeLock(active) {
  const sentinelRef = useRef(null);

  useEffect(() => {
    let cancelled = false;

    const release = async () => {
      const current = sentinelRef.current;
      sentinelRef.current = null;
      if (current) {
        try {
          await current.release();
        } catch {
          // Ignore release failures
        }
      }
    };

    const request = async () => {
      if (
        cancelled ||
        !active ||
        typeof navigator === 'undefined' ||
        !('wakeLock' in navigator) ||
        document.visibilityState !== 'visible'
      ) {
        return;
      }

      try {
        if (!sentinelRef.current) {
          const sentinel = await navigator.wakeLock.request('screen');
          if (cancelled) {
            await sentinel.release().catch(() => {});
            return;
          }
          sentinelRef.current = sentinel;
          sentinel.addEventListener?.('release', () => {
            if (sentinelRef.current === sentinel) {
              sentinelRef.current = null;
            }
          });
        }
      } catch {
        // Feature-detected; fail silently if blocked or unsupported
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        request();
      } else {
        release();
      }
    };

    if (active) {
      request();
      document.addEventListener('visibilitychange', handleVisibility);
    } else {
      release();
    }

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      release();
    };
  }, [active]);
}
