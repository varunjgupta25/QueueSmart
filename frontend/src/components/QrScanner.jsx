import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Flashlight,
  ImageUp,
  RefreshCw,
  ShieldCheck,
  SwitchCamera,
} from 'lucide-react';
import { AlertBanner } from './AlertBanner';
import { SkeletonBox } from './Skeletons';

function pickBackCameraIndex(cameraList) {
  if (!Array.isArray(cameraList) || cameraList.length === 0) return 0;
  const backIdx = cameraList.findIndex((cam) => {
    const label = cam.label || '';
    return /back|rear|environment/i.test(label) && !/front|user|selfie|facetime/i.test(label);
  });
  if (backIdx >= 0) return backIdx;
  const nonFrontIdx = cameraList.findIndex(
    (cam) => !/front|user|selfie|facetime/i.test(cam.label || '')
  );
  return nonFrontIdx >= 0 ? nonFrontIdx : 0;
}

function getCameraFacingLabel(camera) {
  const label = camera?.label || '';
  if (/front|user|facetime/i.test(label)) return 'Front camera active';
  if (/back|rear|environment/i.test(label)) return 'Back camera active';
  return 'Switch camera';
}

function isEmbeddedWebView() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /WhatsApp|FBAN|FBAV|Instagram|Line|MicroMessenger|\bwv\b/i.test(ua);
}

function triggerScanHaptic() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(40);
    }
  } catch {
    // Ignore vibration unsupported / blocked errors
  }
}

export function QrScanner({
  active,
  loading = false,
  disabled = false,
  onStart,
  onScan,
  onClose,
}) {
  const rawId = useId().replace(/:/g, '');
  const containerId = `qs-qr-reader-${rawId}`;
  const fileContainerId = `qs-qr-file-${rawId}`;

  const [scannerState, setScannerState] = useState('asking'); // asking | scanning | decoded | denied | no-camera | error
  const [errorDetail, setErrorDetail] = useState('');
  const [fileError, setFileError] = useState('');
  const [scanningFile, setScanningFile] = useState(false);
  const [decodedPreview, setDecodedPreview] = useState('');
  const [cameras, setCameras] = useState([]);
  const [cameraIndex, setCameraIndex] = useState(null); // null = auto-select back/environment camera
  const activeCameraIndexRef = useRef(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [restartNonce, setRestartNonce] = useState(0);
  const [cameraStalled, setCameraStalled] = useState(false);
  const inAppWebView = isEmbeddedWebView();

  const qrInstanceRef = useRef(null);
  const isStoppingRef = useRef(false);
  const hasDecodedRef = useRef(false);
  const decodeTimerRef = useRef(null);
  const fileInputRef = useRef(null);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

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
      setDecodedPreview('');
      setScannerState('asking');
      setCameraIndex(null);
      return undefined;
    }

    let cancelled = false;
    hasDecodedRef.current = false;
    setScannerState('asking');
    setDecodedPreview('');
    setCameraStalled(false);
    setErrorDetail('');
    setFileError('');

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
        setErrorDetail('Camera access requires HTTPS or localhost.');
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
      const backDefaultIdx = pickBackCameraIndex(availableCameras);
      const hasManualCamera =
        typeof cameraIndex === 'number' &&
        cameraIndex >= 0 &&
        cameraIndex < availableCameras.length;
      const targetIndex = hasManualCamera ? cameraIndex : backDefaultIdx;
      activeCameraIndexRef.current = targetIndex;

      const chosenCamera = availableCameras[targetIndex];
      const scanner = new Html5Qrcode(containerId, { verbose: false });
      qrInstanceRef.current = scanner;

      // In default mode (cameraIndex === null), ask the browser directly for the rear camera first.
      const primaryConfig = hasManualCamera
        ? chosenCamera?.id
          ? { deviceId: { exact: chosenCamera.id } }
          : { facingMode: 'environment' }
        : { facingMode: 'environment' };

      const startConfig = {
        fps: 10,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
          const minEdge = Math.min(viewfinderWidth || 260, viewfinderHeight || 260);
          const size = Math.max(150, Math.min(220, Math.floor(minEdge * 0.72)));
          return { width: size, height: size };
        },
      };

      const onDecodeSuccess = (decodedText) => {
        if (hasDecodedRef.current || cancelled) return;
        hasDecodedRef.current = true;
        const trimmed = String(decodedText || '').trim();
        const looksLikeQs1 = trimmed.startsWith('QS1:');
        triggerScanHaptic();
        setDecodedPreview(looksLikeQs1 ? 'QS1: branch QR locked' : 'QR code detected');
        setScannerState('decoded');
        const reducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const feedbackDelay = reducedMotion ? 0 : 260;
        stopScanner().finally(() => {
          if (cancelled) return;
          decodeTimerRef.current = setTimeout(() => {
            if (!cancelled) {
              onScanRef.current?.(decodedText);
            }
          }, feedbackDelay);
        });
      };

      try {
        try {
          await scanner.start(
            primaryConfig,
            startConfig,
            onDecodeSuccess,
            () => {
              // Per-frame decode misses are expected; ignore silently
            }
          );
        } catch (primaryErr) {
          // If facingMode constraint fails on a device, fall back to the picked back camera ID
          if (!hasManualCamera && chosenCamera?.id) {
            await scanner.start(
              { deviceId: { exact: chosenCamera.id } },
              startConfig,
              onDecodeSuccess,
              () => {}
            );
          } else {
            throw primaryErr;
          }
        }

        if (cancelled) {
          await stopScanner();
          return;
        }

        try {
          const trackSettings = scanner.getRunningTrackSettings?.();
          if (trackSettings?.deviceId) {
            const matchedIdx = availableCameras.findIndex(
              (cam) => cam.id === trackSettings.deviceId
            );
            if (matchedIdx >= 0) {
              activeCameraIndexRef.current = matchedIdx;
            }
          }
        } catch {
          // Keep computed default index if track settings aren't exposed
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
        onCloseRef.current?.();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      clearTimeout(stallTimer);
      if (decodeTimerRef.current) {
        clearTimeout(decodeTimerRef.current);
        decodeTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibility);
      stopScanner();
    };
  }, [active, cameraIndex, restartNonce, containerId, stopScanner]);

  const handleFlipCamera = () => {
    if (cameras.length <= 1) return;
    const current =
      typeof cameraIndex === 'number' ? cameraIndex : activeCameraIndexRef.current;
    setCameraIndex((current + 1) % cameras.length);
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

  const handleImageUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || scanningFile || loading) return;

    setFileError('');
    setScanningFile(true);
    const fileScanner = new Html5Qrcode(fileContainerId, { verbose: false });
    try {
      const decodedText = await fileScanner.scanFile(file, false);
      const trimmed = String(decodedText || '').trim();
      triggerScanHaptic();
      setDecodedPreview(trimmed.startsWith('QS1:') ? 'QS1: branch QR locked' : 'QR code detected');
      await stopScanner();
      onScanRef.current?.(trimmed);
    } catch {
      setFileError(
        'Could not read a QueueSmart QS1 QR from that image. Try a clearer photo or paste the QS1: code below.'
      );
    } finally {
      try {
        fileScanner.clear();
      } catch {
        // Ignore cleanup errors
      }
      setScanningFile(false);
    }
  };

  const isFailedState =
    active && (scannerState === 'denied' || scannerState === 'no-camera' || scannerState === 'error');
  const isLockedState = loading || (active && scannerState === 'decoded');
  const activeCamera =
    cameras[typeof cameraIndex === 'number' ? cameraIndex : activeCameraIndexRef.current] || null;

  return (
    <div className="w-full flex flex-col gap-sm">
      <div id={fileContainerId} className="hidden" aria-hidden="true" />

      {/* Progressive 3-step scanner indicator */}
      <div
        aria-label="Scanner status"
        className="grid grid-cols-3 gap-1.5 text-center font-label text-[11px]"
      >
        <div
          className={`px-2 py-1 rounded-md border ${
            !active && !loading
              ? 'bg-primary-soft border-primary/30 text-primary'
              : active && scannerState === 'asking'
                ? 'bg-primary-soft border-primary/30 text-primary'
                : isFailedState
                  ? 'bg-danger-soft border-danger/30 text-danger'
                  : 'bg-success-soft border-success/20 text-success'
          }`}
        >
          1. Permission
        </div>
        <div
          className={`px-2 py-1 rounded-md border ${
            active && scannerState === 'scanning'
              ? 'bg-primary-soft border-primary/30 text-primary'
              : isLockedState
                ? 'bg-success-soft border-success/20 text-success'
                : 'bg-background border-border text-muted'
          }`}
        >
          2. Viewfinder
        </div>
        <div
          className={`px-2 py-1 rounded-md border ${
            isLockedState
              ? 'bg-success-soft border-success/30 text-success'
              : 'bg-background border-border text-muted'
          }`}
        >
          3. QS1 Locked
        </div>
      </div>

      {/* Viewfinder box: keeps stable min-height and never hides #containerId while camera starts */}
      <div
        className={`relative w-full min-h-[250px] rounded-lg overflow-hidden border transition-colors ${
          !active || isLockedState || isFailedState ? 'aspect-[4/3]' : ''
        } ${
          isLockedState
            ? 'border-success ring-2 ring-success/30 bg-success-soft'
            : isFailedState
              ? 'border-danger/60 bg-surface'
              : !active
                ? 'border-border bg-background'
                : 'border-border bg-on-surface'
        } flex flex-col items-center justify-center`}
      >
        <div
          id={containerId}
          className={active && !isLockedState && !isFailedState ? 'w-full' : 'hidden'}
        />

        {/* Ready / Permission Gate */}
        {!active && !isLockedState && (
          <div className="relative w-full h-full p-md flex flex-col items-center justify-center text-center gap-sm">
            <SkeletonBox className="pointer-events-none absolute inset-4 rounded-lg bg-slate-200/35 border border-dashed border-border" />
            <div className="relative z-10 flex flex-col items-center gap-xs max-w-[280px]">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary-soft text-primary font-label text-xs">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>On-device camera only</span>
              </div>
              <p className="font-body text-body-md text-muted text-pretty">
                Frames stay in your browser — no photos or video are uploaded or stored.
              </p>
              <button
                type="button"
                onClick={() => onStart?.()}
                disabled={disabled || loading || scanningFile}
                className="mt-xs inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:bg-disabled disabled:text-on-disabled disabled:cursor-not-allowed"
              >
                <Camera className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span>Start camera</span>
              </button>
            </div>
          </div>
        )}

        {/* Active Viewfinder Framing Brackets + Scan-line */}
        {active && !isLockedState && scannerState === 'scanning' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center p-md"
          >
            <div className="relative w-44 h-44 sm:w-48 sm:h-48 overflow-hidden">
              <span className="absolute top-0 left-0 w-6 h-6 border-t-[3px] border-l-[3px] border-primary rounded-tl-md" />
              <span className="absolute top-0 right-0 w-6 h-6 border-t-[3px] border-r-[3px] border-primary rounded-tr-md" />
              <span className="absolute bottom-0 left-0 w-6 h-6 border-b-[3px] border-l-[3px] border-primary rounded-bl-md" />
              <span className="absolute bottom-0 right-0 w-6 h-6 border-b-[3px] border-r-[3px] border-primary rounded-br-md" />
              <span className="qs-scan-line absolute top-2 left-2 right-2 h-0.5 rounded-full bg-primary/90 shadow-sm" />
            </div>
            <span className="mt-sm px-2.5 py-1 rounded-full bg-on-surface/75 text-on-primary font-label text-xs">
              Align QueueSmart QS1: QR inside frame
            </span>
          </div>
        )}

        {/* Instant QS1 Lock-On / Verification Feedback */}
        {isLockedState && (
          <div
            role="status"
            aria-live="polite"
            className="absolute inset-0 z-20 bg-success-soft/95 text-success p-md flex flex-col items-center justify-center text-center gap-xs"
          >
            <CheckCircle2 className="w-10 h-10" aria-hidden="true" />
            <p className="font-title text-title-md">
              {decodedPreview || 'QS1: branch QR locked'}
            </p>
            <p className="font-body text-body-md text-on-surface">
              Verifying 25m branch radius &amp; live counters…
            </p>
          </div>
        )}

        {/* Permission Initializing */}
        {active && !isLockedState && scannerState === 'asking' && (
          <div className="absolute inset-0 z-20 bg-on-surface/90 text-on-primary p-md flex flex-col items-center justify-center text-center gap-xs">
            <SkeletonBox className="pointer-events-none absolute inset-4 rounded-lg bg-white/10" />
            <div className="relative z-10 flex flex-col items-center gap-xs max-w-[290px]">
              <Camera
                className="w-7 h-7 text-on-primary/90 animate-pulse motion-reduce:animate-none"
                aria-hidden="true"
              />
              <p className="font-label text-label-md">
                {cameraStalled ? 'Camera still starting…' : 'Requesting camera permission…'}
              </p>
              <p className="font-body text-body-md text-on-primary/80">
                {cameraStalled || inAppWebView
                  ? 'Opened inside WhatsApp or an in-app browser? Open this page directly in Chrome or use manual entry below.'
                  : 'Tap Allow when your browser asks for camera access.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  stopScanner();
                  onClose?.();
                }}
                className="mt-xs inline-flex items-center h-[36px] px-md rounded-md border border-white/30 text-on-primary font-label text-xs hover:bg-white/10"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Recoverable Camera Denied / Unsupported / Error States */}
        {isFailedState && (
          <div className="absolute inset-0 z-20 bg-surface text-on-surface p-md flex flex-col items-center justify-center text-center gap-xs overflow-y-auto">
            <CameraOff className="w-7 h-7 text-danger shrink-0" aria-hidden="true" />
            {scannerState === 'denied' && (
              <>
                <p className="font-label text-label-md text-danger">Camera permission blocked</p>
                <p className="font-body text-xs text-muted max-w-[300px]">
                  Tap the lock/tune icon in your browser address bar → Permissions → Camera → Allow (on Safari: Settings → Safari → Camera), then retry.
                </p>
              </>
            )}
            {scannerState === 'no-camera' && (
              <>
                <p className="font-label text-label-md text-on-surface">No camera detected</p>
                <p className="font-body text-xs text-muted max-w-[300px]">
                  This device has no available camera. Upload a QR photo or paste the QS1: code below.
                </p>
              </>
            )}
            {scannerState === 'error' && (
              <AlertBanner
                variant="error"
                title="Camera unavailable"
                message={errorDetail || 'Unable to scan right now.'}
                className="w-full text-left"
              />
            )}
            <div className="flex flex-wrap items-center justify-center gap-xs pt-xs">
              <button
                type="button"
                onClick={() => setRestartNonce((n) => n + 1)}
                className="inline-flex items-center gap-xs h-[38px] px-md rounded-md bg-primary text-on-primary font-label text-label-md"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>Try camera again</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  stopScanner();
                  onClose?.();
                }}
                className="inline-flex items-center h-[38px] px-sm rounded-md border border-border text-muted hover:text-on-surface font-label text-xs"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>

      {(cameraStalled || inAppWebView || isFailedState) && (
        <AlertBanner
          variant="info"
          title="Camera stalled in an in-app browser?"
          message="If you opened this link in WhatsApp or an embedded WebView, tap the menu (⋮) and choose Open in Chrome, or upload/paste the QS1: code below."
        />
      )}

      {fileError && (
        <AlertBanner variant="warning" title="QR image check" message={fileError} />
      )}

      {/* Action bar: Viewfinder controls when scanning, or QR image upload fallback */}
      <div className="flex flex-wrap items-center justify-between gap-xs">
        {active && scannerState === 'scanning' ? (
          <>
            <div className="flex flex-wrap items-center gap-xs">
              {cameras.length > 1 && (
                <button
                  type="button"
                  onClick={handleFlipCamera}
                  className="inline-flex items-center gap-xs h-[38px] px-sm rounded-md bg-surface border border-border text-on-surface font-label text-xs hover:bg-background"
                  title={getCameraFacingLabel(activeCamera)}
                >
                  <SwitchCamera className="w-4 h-4" aria-hidden="true" />
                  <span>Flip camera</span>
                </button>
              )}
              {torchSupported && (
                <button
                  type="button"
                  aria-pressed={torchOn}
                  onClick={handleToggleTorch}
                  className={`inline-flex items-center gap-xs h-[38px] px-sm rounded-md border font-label text-xs ${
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
              className="inline-flex items-center h-[38px] px-sm rounded-md border border-border text-muted hover:text-on-surface font-label text-xs"
            >
              Stop camera
            </button>
          </>
        ) : (
          <div className="w-full flex items-center justify-between gap-xs">
            <span className="font-body text-xs text-muted">
              Or upload a photo of the entrance QR:
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageUpload}
              className="hidden"
              aria-label="Upload QR image"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled || loading || scanningFile}
              className="inline-flex items-center gap-xs h-[36px] px-sm rounded-md bg-surface border border-border text-on-surface font-label text-xs hover:bg-background disabled:opacity-50 shrink-0"
            >
              <ImageUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{scanningFile ? 'Reading QR…' : 'Upload QR image'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
