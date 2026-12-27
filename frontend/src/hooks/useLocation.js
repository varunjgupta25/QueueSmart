import { useCallback, useEffect, useRef, useState } from 'react';

const GEOLOCATION_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 5000,
};

const FRESH_GEOLOCATION_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 0,
};

/**
 * Watches browser geolocation in memory only.
 * Never persists or logs coordinates.
 * Status: idle | asking | granted | denied | unavailable | timeout | insecure
 */
export function useLocation({ autoStart = true } = {}) {
  const [coords, setCoords] = useState(null); // { lat, lng } | null
  const [accuracy, setAccuracy] = useState(null);
  const [status, setStatus] = useState('idle');
  const watchIdRef = useRef(null);

  const clearWatch = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const handlePositionError = useCallback((err) => {
    if (err?.code === 1) {
      setStatus('denied');
    } else if (err?.code === 3) {
      setStatus('timeout');
    } else {
      setStatus('unavailable');
    }
  }, []);

  const startWatch = useCallback(() => {
    clearWatch();

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setStatus('insecure');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('unavailable');
      return;
    }

    setStatus('asking');

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        setCoords({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        });
        setAccuracy(position.coords.accuracy);
        setStatus('granted');
      },
      handlePositionError,
      GEOLOCATION_OPTIONS
    );
  }, [clearWatch, handlePositionError]);

  const forceRefresh = useCallback(() => {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setStatus('insecure');
      return Promise.resolve(null);
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('unavailable');
      return Promise.resolve(null);
    }

    setStatus('asking');

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const nextCoords = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          };
          const nextAccuracy = position.coords.accuracy;
          setCoords(nextCoords);
          setAccuracy(nextAccuracy);
          setStatus('granted');
          startWatch();
          resolve({ coords: nextCoords, accuracy: nextAccuracy });
        },
        (err) => {
          handlePositionError(err);
          resolve(null);
        },
        FRESH_GEOLOCATION_OPTIONS
      );
    });
  }, [handlePositionError, startWatch]);

  useEffect(() => {
    if (autoStart) {
      startWatch();
    }
    return () => {
      clearWatch();
    };
  }, [autoStart, startWatch, clearWatch]);

  return {
    coords,
    accuracy,
    status,
    retry: forceRefresh,
    forceRefresh,
    stop: clearWatch,
  };
}
