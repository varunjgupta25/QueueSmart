import { useCallback, useEffect, useRef, useState } from 'react';

const GEOLOCATION_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 5000,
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
      (err) => {
        if (err.code === 1) {
          setStatus('denied');
        } else if (err.code === 3) {
          setStatus('timeout');
        } else {
          setStatus('unavailable');
        }
      },
      GEOLOCATION_OPTIONS
    );
  }, [clearWatch]);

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
    retry: startWatch,
    stop: clearWatch,
  };
}
