import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { CameraOff, Flashlight, RefreshCw, SwitchCamera } from 'lucide-react';
import { AlertBanner } from './AlertBanner';

function pickBackCameraIndex(cameraList) {
  if (!Array.isArray(cameraList) || cameraList.length === 0) return 0;
  const backIdx = cameraList.findIndex((cam) =>
    /back|rear|environment/i.test(cam.label || '')
  );
  return backIdx >= 0 ? backIdx : 0;
}

function isEmbeddedWebView() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /WhatsApp|FBAN|FBAV|Instagram|Line|MicroMessenger|\bwv\b/i.test(ua);
}

export function QrScanner({ active, onScan, onClose }) {
  const rawId = useId().replace(/:/g, '');
  const containerId = `qs-qr-reader-${rawId}`;

  const [scannerState, setScannerState] = useState('asking'); // asking | scanning | denied | no-camera | error
  const [errorDetail, setErrorDetail] = useState('');
  const [cameras, setCameras] = useState([]);
  const [cameraIndex, setCameraIndex] = useState(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [restartNonce, setRestartNonce] = useState(0);
  const [cameraStalled, setCameraStalled] = useState(false);
  const inAppWebView = isEmbeddedWebView();

  const qrInstanceRef = useRef(null);
  const isStoppingRef = useRef(false);
  const hasDecodedRef = useRef(false);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const stopCameraTracks = useCallback(() => {
    const container = document.getElementById(containerId);
    if (!container) return;
    const videos = container.querySelectorAll('video');
    videos.forEach((video) => {
      const stream = video.srcObject;
      if (stream && typeof stream.getTracks === 'function') {
        stream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // Ignore track stop errors
          }
        });
      }
      video.srcObject = null;
    });
  }, [containerId]);

  const stopScanner = useCallback(async () => {
    if (isStoppingRef.current) return;
    isStoppingRef.current = true;
    setTorchOn(false);
    setTorchSupported(false);

    const instance = qrInstanceRef.current;
    qrInstanceRef.current = null;

    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
      } catch {
        // Ignore stop errors if already stopped
      }
      try {
        instance.clear();
      } catch {
        // Ignore clear errors
      }
    }

    stopCameraTracks();
    isStoppingRef.current = false;
  }, [stopCameraTracks]);

  useEffect(() => {
    if (!active) {
      stopScanner();
      return undefined;
    }

    let cancelled = false;
    hasDecodedRef.current = false;
    setScannerState('asking');
    setCameraStalled(false);
    setErrorDetail('');

    const stallTimer = setTimeout(() => {
      if (!cancelled) {
        setCameraStalled(true);
      }
    }, 4000);

    async function start() {
      await stopScanner();
      if (cancelled) return;

      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setScannerState('error');
        setErrorDetail('Camera requires HTTPS or localhost.');
        return;
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setScannerState('no-camera');
        return;
      }

      let availableCameras = [];
      try {
        availableCameras = await Html5Qrcode.getCameras();
      } catch (err) {
        if (cancelled) return;
        const msg = String(err?.message || err || '');
        if (/NotAllowedError|Permission/i.test(msg)) {
          setScannerState('denied');
        } else if (/NotFoundError|Requested device not found/i.test(msg)) {
          setScannerState('no-camera');
        } else {
          setScannerState('error');
          setErrorDetail('Unable to access device camera.');
        }
        return;
      }

      if (cancelled) return;

      if (!availableCameras || availableCameras.length === 0) {
        setScannerState('no-camera');
        return;
      }

      setCameras(availableCameras);
      const targetIndex =
        cameraIndex < availableCameras.length
          ? cameraIndex
          : pickBackCameraIndex(availableCameras);

      const chosenCamera = availableCameras[targetIndex];
      const scanner = new Html5Qrcode(containerId, { verbose: false });
      qrInstanceRef.current = scanner;

      const cameraConfig = chosenCamera?.id
        ? { deviceId: { exact: chosenCamera.id } }
        : { facingMode: 'environment' };

      try {
        await scanner.start(
          cameraConfig,
          { fps: 10, qrbox: { width: 210, height: 210 } },
          (decodedText) => {
            if (hasDecodedRef.current || cancelled) return;
            hasDecodedRef.current = true;
            stopScanner().finally(() => {
              onScanRef.current?.(decodedText);
            });
          },
          () => {
            // Per-frame decode misses are expected; ignore silently
          }
        );

        if (cancelled) {
          await stopScanner();
          return;
        }

        setScannerState('scanning');

        try {
          const capabilities = scanner.getRunningTrackCapabilities?.();
          setTorchSupported(Boolean(capabilities && capabilities.torch));
        } catch {
          setTorchSupported(false);
        }
      } catch (err) {
        if (cancelled) return;
        await stopScanner();
        const msg = String(err?.message || err || '');
        if (/NotAllowedError|Permission/i.test(msg)) {
          setScannerState('denied');
        } else if (/NotFoundError|no camera/i.test(msg)) {
          setScannerState('no-camera');
        } else {
          setScannerState('error');
          setErrorDetail('Could not start camera preview. Please try again.');
        }
      }
    }

    start();

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stopScanner();
        onClose?.();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      clearTimeout(stallTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      stopScanner();
    };
  }, [active, cameraIndex, restartNonce, containerId, stopScanner, onClose]);

  const handleFlipCamera = () => {
    if (cameras.length <= 1) return;
    setCameraIndex((prev) => (prev + 1) % cameras.length);
  };

  const handleToggleTorch = async () => {
    const instance = qrInstanceRef.current;
    if (!instance || !torchSupported) return;
    const nextTorch = !torchOn;
    try {
      await instance.applyVideoConstraints({
        advanced: [{ torch: nextTorch }],
      });
      setTorchOn(nextTorch);
    } catch {
      setTorchSupported(false);
    }
  };

  if (!active) return null;

  return (
    <div className="w-full flex flex-col gap-sm">
      <div className="relative w-full rounded-lg overflow-hidden border border-border bg-on-surface min-h-[240px] flex flex-col items-center justify-center">
        <div id={containerId} className="w-full" />

        {scannerState === 'asking' && (
          <div className="absolute inset-0 bg-on-surface/90 text-on-primary p-md flex flex-col items-center justify-center text-center gap-xs">
            <p className="font-label text-label-md">
              {cameraStalled ? 'Camera still starting...' : 'Asking camera permission...'}
            </p>
            <p className="font-body text-body-md text-on-primary/80">
              {cameraStalled || inAppWebView
                ? 'Opened inside WhatsApp or an in-app browser? Open this page directly in Chrome or enter the QS1: code below.'
                : 'Allow camera access to scan the entrance QR code.'}
            </p>
          </div>
        )}

        {(scannerState === 'denied' || scannerState === 'no-camera' || scannerState === 'error') && (
          <div className="absolute inset-0 bg-surface text-on-surface p-md flex flex-col items-center justify-center text-center gap-sm">
            <CameraOff className="w-8 h-8 text-danger" aria-hidden="true" />
            {scannerState === 'denied' && (
              <>
                <p className="font-label text-label-md text-danger">Camera permission denied</p>
                <p className="font-body text-body-md text-muted">
                  Open your browser site settings, allow Camera for this site, and tap Try again.
                </p>
              </>
            )}
            {scannerState === 'no-camera' && (
              <>
                <p className="font-label text-label-md text-on-surface">No camera found</p>
                <p className="font-body text-body-md text-muted">
                  No camera was detected on this device. Use the manual code entry below.
                </p>
              </>
            )}
            {scannerState === 'error' && (
              <AlertBanner
                variant="error"
                title="Camera error"
                message={errorDetail || 'Unable to scan right now.'}
                className="w-full text-left"
              />
            )}
            <button
              type="button"
              onClick={() => setRestartNonce((n) => n + 1)}
              className="inline-flex items-center gap-xs h-[40px] px-md rounded-md bg-primary text-on-primary font-label text-label-md"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Try again</span>
            </button>
          </div>
        )}
      </div>

      {(cameraStalled || inAppWebView || scannerState === 'denied' || scannerState === 'error' || scannerState === 'no-camera') && (
        <AlertBanner
          variant="info"
          title="Camera stalled in an in-app browser?"
          message="If you opened this link in WhatsApp or an embedded WebView, tap the menu (⋮) and choose Open in Chrome, or paste the QS1: code below."
        />
      )}

      {scannerState === 'scanning' && (
        <div className="flex flex-wrap items-center justify-between gap-xs">
          <div className="flex items-center gap-xs">
            {cameras.length > 1 && (
              <button
                type="button"
                onClick={handleFlipCamera}
                className="inline-flex items-center gap-xs h-[40px] px-sm rounded-md bg-surface border border-border text-on-surface font-label text-body-md hover:bg-background"
              >
                <SwitchCamera className="w-4 h-4" aria-hidden="true" />
                <span>Flip camera</span>
              </button>
            )}
            {torchSupported && (
              <button
                type="button"
                onClick={handleToggleTorch}
                className={`inline-flex items-center gap-xs h-[40px] px-sm rounded-md border font-label text-body-md ${
                  torchOn
                    ? 'bg-primary-soft border-primary text-primary'
                    : 'bg-surface border-border text-on-surface hover:bg-background'
                }`}
              >
                <Flashlight className="w-4 h-4" aria-hidden="true" />
                <span>{torchOn ? 'Torch on' : 'Torch'}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              stopScanner();
              onClose?.();
            }}
            className="inline-flex items-center h-[40px] px-sm rounded-md border border-border text-muted hover:text-on-surface font-label text-body-md"
          >
            Stop camera
          </button>
        </div>
      )}
    </div>
  );
}
