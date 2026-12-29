import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Building2, Camera, CheckCircle2, MapPin, RefreshCw, RotateCcw } from 'lucide-react';
import {
  getMyToken,
  getOrgCheckInInfo,
  joinQueue,
  lookupBranchByQr,
  subscribeEvents,
  subscribeQueue,
} from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { CheckInSteps } from '../../components/CheckInSteps';
import { ConnectionBadge } from '../../components/ConnectionBadge';
import { DistanceMeter } from '../../components/DistanceMeter';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { QrScanner } from '../../components/QrScanner';
import { ServiceCard } from '../../components/ServiceCard';
import { CheckInCardSkeleton, ServiceListSkeleton } from '../../components/Skeletons';
import { useLocation } from '../../hooks/useLocation';
import { unlockAlertAudio } from '../../utils/alerts';
import { evaluateGeofence } from '../../utils/geo';

export function UserCheckInPage() {
  const { user, logout } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const preferredService = searchParams.get('service') || '';

  const [checkingExistingToken, setCheckingExistingToken] = useState(true);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [lookingUp, setLookingUp] = useState(false);

  const [scannedBranch, setScannedBranch] = useState(null);
  const [verifiedQrToken, setVerifiedQrToken] = useState('');
  const [verifiedCoords, setVerifiedCoords] = useState(null);

  const [joiningService, setJoiningService] = useState('');
  const [refreshingBranch, setRefreshingBranch] = useState(false);
  const [flowError, setFlowError] = useState('');
  const [flowErrorCode, setFlowErrorCode] = useState('');

  const liveLocation = useLocation({ autoStart: true });

  const effectiveStatus = liveLocation.status;
  const effectiveCoords = liveLocation.coords;
  const effectiveAccuracy = liveLocation.accuracy;

  const loadInitialContext = useCallback(async () => {
    setCheckingExistingToken(true);
    try {
      const existingToken = await getMyToken();
      if (existingToken) {
        navigate('/user/token', { replace: true });
        return;
      }
    } catch {
      // Allow proceeding to scan even if pre-check had a transient issue
    } finally {
      setCheckingExistingToken(false);
    }
  }, [navigate]);

  useEffect(() => {
    loadInitialContext();
  }, [loadInitialContext]);

  const scannedOrgMeta = useMemo(() => {
    if (!scannedBranch) return null;
    return {
      id: scannedBranch.org_id,
      name: scannedBranch.name,
      lat: scannedBranch.lat,
      lng: scannedBranch.lng,
      radius_m: scannedBranch.radius_m,
    };
  }, [scannedBranch]);

  const geofence = useMemo(() => {
    if (effectiveStatus !== 'granted' || !effectiveCoords || !scannedOrgMeta) return null;
    return evaluateGeofence({
      userCoords: effectiveCoords,
      accuracy: effectiveAccuracy,
      org: scannedOrgMeta,
    });
  }, [effectiveStatus, effectiveCoords, effectiveAccuracy, scannedOrgMeta]);

  const locationGranted = effectiveStatus === 'granted' && Boolean(effectiveCoords);
  const locationBlocked =
    effectiveStatus === 'denied' ||
    effectiveStatus === 'insecure' ||
    effectiveStatus === 'unavailable';
  const canOpenScanner = !lookingUp;

  const steps = useMemo(() => {
    const step1Status = locationGranted
      ? 'done'
      : locationBlocked
        ? 'blocked'
        : 'current';

    const step2Status = !locationGranted
      ? 'pending'
      : scannedBranch
        ? 'done'
        : 'current';

    const step3Status = !locationGranted || !scannedBranch ? 'pending' : 'current';

    return [
      { id: 'location', label: '1. Allow location', status: step1Status },
      { id: 'qr', label: '2. Scan entrance QR', status: step2Status },
      { id: 'service', label: '3. Pick service', status: step3Status },
    ];
  }, [locationGranted, locationBlocked, scannedBranch]);

  const refreshScannedBranch = useCallback(
    async (orgId, { manual = false } = {}) => {
      if (!orgId) return;
      if (manual) {
        setRefreshingBranch(true);
        setFlowError('');
        setFlowErrorCode('');
      }
      try {
        const [freshFix, updated] = await Promise.all([
          manual ? liveLocation.forceRefresh() : Promise.resolve(null),
          getOrgCheckInInfo(orgId),
        ]);
        if (freshFix?.coords) {
          setVerifiedCoords(freshFix.coords);
        }
        setScannedBranch(updated);
      } catch (err) {
        if (manual) {
          setFlowError(getErrorMessage(err, 'Unable to refresh branch counters right now.'));
        }
      } finally {
        if (manual) setRefreshingBranch(false);
      }
    },
    [liveLocation]
  );

  const scannedOrgId = scannedBranch?.org_id || '';
  const scannedServiceKeys = (scannedBranch?.services || [])
    .map((s) => s.service)
    .join(',');

  useEffect(() => {
    if (!scannedOrgId) return undefined;

    const unsubEvents = subscribeEvents(scannedOrgId, (evt) => {
      if (evt?.event === 'resync' || evt?.event === 'queue_update') {
        refreshScannedBranch(scannedOrgId);
      }
    });

    return () => {
      unsubEvents?.();
    };
  }, [scannedOrgId, refreshScannedBranch]);

  useEffect(() => {
    if (!scannedOrgId || !scannedServiceKeys) return undefined;

    const serviceKeys = scannedServiceKeys.split(',').filter(Boolean);
    const unsubs = serviceKeys.map((serviceKey) =>
      subscribeQueue(scannedOrgId, serviceKey, () => {
        refreshScannedBranch(scannedOrgId);
      })
    );

    return () => {
      unsubs.forEach((u) => u?.());
    };
  }, [scannedOrgId, scannedServiceKeys, refreshScannedBranch]);

  const handleLookupQr = useCallback(
    async (qrToken) => {
      const trimmed = (qrToken || '').trim();
      if (!trimmed || lookingUp) return;
      unlockAlertAudio();
      setFlowError('');
      setFlowErrorCode('');

      if (!trimmed.startsWith('QS1:')) {
        setScannerOpen(false);
        setManualCode('');
        setFlowErrorCode('NON_QUEUESMART_QR');
        setFlowError(
          getErrorMessage(
            { code: 'NON_QUEUESMART_QR' },
            'Scan this QR inside QueueSmart. This code is not a valid QueueSmart entrance QR.'
          )
        );
        return;
      }

      if (!effectiveCoords) {
        setScannerOpen(false);
        setFlowErrorCode('GPS_REQUIRED');
        setFlowError(
          effectiveStatus === 'denied'
            ? 'Location permission is denied. Enable Location for QueueSmart and retry.'
            : effectiveStatus === 'timeout'
              ? 'GPS request timed out before check-in. Tap Retry GPS and scan again.'
              : 'Waiting for your GPS fix before verifying the branch radius. Allow/retry location and scan again.'
        );
        return;
      }

      setLookingUp(true);
      try {
        const branchInfo = await lookupBranchByQr({
          qr_token: trimmed,
          lat: effectiveCoords.lat,
          lng: effectiveCoords.lng,
          accuracy: effectiveAccuracy,
        });
        setScannerOpen(false);
        setScannedBranch(branchInfo);
        setVerifiedQrToken(branchInfo.verified_qr_token || trimmed);
        setVerifiedCoords(effectiveCoords);
        setManualCode('');
      } catch (err) {
        const code = err?.code || '';
        setFlowErrorCode(code);
        setScannerOpen(false);
        if (code === 'INVALID_QR' || code === 'EXPIRED_QR') {
          setManualCode('');
        }
        setFlowError(getErrorMessage(err, 'Could not verify entrance QR. Try scanning again.'));
      } finally {
        setLookingUp(false);
      }
    },
    [effectiveCoords, effectiveAccuracy, effectiveStatus, lookingUp]
  );

  const handleJoinService = useCallback(
    async (serviceKey) => {
      const activeCoords = effectiveCoords || verifiedCoords;
      if (!scannedBranch || !verifiedQrToken || !activeCoords || joiningService) return;
      unlockAlertAudio();
      setJoiningService(serviceKey);
      setFlowError('');
      setFlowErrorCode('');

      try {
        await joinQueue({
          org_id: scannedBranch.org_id,
          service: serviceKey,
          lat: activeCoords.lat,
          lng: activeCoords.lng,
          accuracy: effectiveAccuracy,
          qr_token: verifiedQrToken,
        });
        navigate('/user/token', { replace: true });
      } catch (err) {
        if (err?.code === 'ALREADY_IN_QUEUE') {
          navigate('/user/token', { replace: true });
          return;
        }
        const code = err?.code || '';
        setFlowErrorCode(code);
        setFlowError(getErrorMessage(err, 'Could not join queue, try again.'));
      } finally {
        setJoiningService('');
      }
    },
    [effectiveCoords, effectiveAccuracy, verifiedCoords, scannedBranch, verifiedQrToken, joiningService, navigate]
  );

  const handleManualSubmit = (e) => {
    e.preventDefault();
    unlockAlertAudio();
    const trimmed = manualCode.trim();
    if (!trimmed) {
      setFlowError('Please enter the entrance code shown at the branch.');
      return;
    }
    handleLookupQr(trimmed);
  };

  const handleOpenScanner = useCallback(() => {
    if (lookingUp) return;
    unlockAlertAudio();
    setFlowError('');
    setFlowErrorCode('');
    setScannerOpen(true);
  }, [lookingUp]);

  const handleCloseScanner = useCallback(() => {
    setScannerOpen(false);
  }, []);

  const handleResetToScanner = (openCamera = false) => {
    unlockAlertAudio();
    setScannedBranch(null);
    setVerifiedQrToken('');
    setVerifiedCoords(null);
    setJoiningService('');
    setFlowError('');
    setFlowErrorCode('');
    setScannerOpen(openCamera);
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <div className="min-h-screen w-full max-w-[420px] mx-auto flex flex-col">
        <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart" />

        <main className="flex-1 px-md py-lg flex flex-col gap-md pb-2xl">
          <header className="flex items-start justify-between gap-sm">
            <div className="min-w-0">
              <h1 className="font-headline text-headline-md text-on-surface">
                {scannedBranch ? scannedBranch.name : 'Scan branch QR'}
              </h1>
              <p className="font-body text-body-md text-muted">
                {scannedBranch
                  ? 'Select a service below to join its queue immediately'
                  : 'Scan the entrance QR code at the participating branch or service center to see open counters and wait times.'}
              </p>
            </div>
            {scannedBranch && (
              <div className="flex items-center gap-xs shrink-0">
                <button
                  type="button"
                  onClick={() => refreshScannedBranch(scannedBranch.org_id, { manual: true })}
                  disabled={refreshingBranch || Boolean(joiningService)}
                  aria-label="Refresh branch counters"
                  className="inline-flex items-center gap-1 h-[40px] px-sm rounded-md bg-surface border border-border font-label text-body-md text-on-surface hover:bg-background disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${refreshingBranch ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleResetToScanner(false)}
                  disabled={Boolean(joiningService)}
                  className="inline-flex items-center gap-1.5 h-[40px] px-sm rounded-md bg-surface border border-border font-label text-body-md text-on-surface hover:bg-background disabled:opacity-50"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  <span>Re-scan</span>
                </button>
              </div>
            )}
          </header>

          {checkingExistingToken ? (
            <CheckInCardSkeleton />
          ) : (
            <>
              <CheckInSteps steps={steps} />

              {/* Location Permission States */}
              {effectiveStatus === 'insecure' && (
                <AlertBanner
                  variant="error"
                  title="Location needs HTTPS"
                  message="Location needs HTTPS to verify you are at the branch. Open QueueSmart over HTTPS or localhost."
                />
              )}

              {effectiveStatus === 'denied' && (
                <div className="bg-surface border border-danger rounded-lg p-md flex flex-col gap-sm">
                  <AlertBanner
                    variant="error"
                    title="Location permission denied"
                    message="Open your browser site settings, allow Location access for QueueSmart, and tap Try again."
                    className="border-0 p-0"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      unlockAlertAudio();
                      liveLocation.retry();
                    }}
                    className="inline-flex items-center justify-center gap-xs h-[44px] px-md rounded-md bg-primary text-on-primary font-label text-label-md"
                  >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                    <span>Try again</span>
                  </button>
                </div>
              )}

              {(effectiveStatus === 'unavailable' || effectiveStatus === 'timeout') && (
                <div className="bg-surface border border-warning/50 rounded-lg p-md flex flex-col gap-sm">
                  <AlertBanner
                    variant="warning"
                    title={
                      effectiveStatus === 'timeout'
                        ? 'Location request timed out'
                        : 'Location unavailable'
                    }
                    message="Could not get a GPS fix. Ensure device location is turned on and try again."
                    className="border-0 p-0"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      unlockAlertAudio();
                      liveLocation.retry();
                    }}
                    className="inline-flex items-center justify-center gap-xs h-[44px] px-md rounded-md bg-primary text-on-primary font-label text-label-md"
                  >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                    <span>Try again</span>
                  </button>
                </div>
              )}

              {(effectiveStatus === 'asking' || effectiveStatus === 'idle') && (
                <div className="bg-primary-soft border border-primary/20 rounded-lg p-md flex items-center justify-between gap-sm">
                  <div className="flex items-start gap-sm">
                    <MapPin className="w-5 h-5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-label text-label-md text-on-surface">
                        Checking your location...
                      </p>
                      <p className="font-body text-body-md text-muted">
                        Allow location permission when your browser asks.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      unlockAlertAudio();
                      liveLocation.retry();
                    }}
                    className="inline-flex items-center justify-center h-[40px] px-md rounded-md bg-primary text-on-primary font-label text-label-md shrink-0"
                  >
                    Allow
                  </button>
                </div>
              )}

              {/* STEP 1: QR Scanner First */}
              {!scannedBranch && (
                <section
                  aria-label="Scan entrance QR"
                  className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col items-center gap-md"
                >
                  {locationGranted ? (
                    <div className="w-full flex flex-col gap-1.5">
                      <div className="w-full flex items-center justify-between gap-sm px-md py-sm rounded-md bg-success-soft border border-success/20">
                        <div className="flex items-center gap-xs text-success min-w-0">
                          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span className="font-label text-label-md truncate">
                            Location ready · 25m check-in radius
                          </span>
                        </div>
                        <div className="flex items-center gap-xs shrink-0">
                          <span className="font-body text-body-md text-muted tabular-nums">
                            {effectiveAccuracy ? `±${Math.round(effectiveAccuracy)}m` : 'GPS ready'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              unlockAlertAudio();
                              liveLocation.forceRefresh();
                            }}
                            aria-label="Refresh GPS location"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-sm border border-success/30 bg-surface font-label text-xs text-on-surface hover:bg-background"
                          >
                            <RefreshCw className="w-3 h-3" aria-hidden="true" />
                            <span>Refresh GPS</span>
                          </button>
                        </div>
                      </div>
                      {effectiveAccuracy != null && effectiveAccuracy > 50 && (
                        <p className="font-body text-xs text-warning px-xs">
                          GPS accuracy is low (±{Math.round(effectiveAccuracy)}m). Step near an entrance or window and tap Refresh GPS for a tighter fix.
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="w-full px-md py-sm rounded-md bg-background border border-border text-center font-body text-body-md text-muted">
                      Camera scanner is ready — location will verify your 25m branch check-in radius.
                    </div>
                  )}

                  <div className="text-center">
                    <h2 className="font-title text-title-md text-on-surface">
                      Scan branch entrance QR
                    </h2>
                    <p className="font-body text-body-md text-muted mt-xs">
                      Scan the QueueSmart QS1 code at the entrance to check live counters within 25m.
                    </p>
                  </div>

                  <AlertBanner
                    variant="error"
                    title="Verification failed"
                    message={flowError}
                    className="w-full"
                    action={
                      flowErrorCode === 'OUT_OF_RANGE' ||
                      flowErrorCode === 'LOW_GPS_ACCURACY' ||
                      flowErrorCode === 'GPS_REQUIRED' ? (
                        <button
                          type="button"
                          onClick={() => {
                            liveLocation.forceRefresh();
                          }}
                          className="inline-flex items-center gap-1 px-sm py-xs rounded-sm border border-border bg-background font-label text-body-md text-on-surface hover:bg-surface"
                        >
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {flowErrorCode === 'OUT_OF_RANGE' ? 'Recheck location' : 'Retry GPS'}
                          </span>
                        </button>
                      ) : flowErrorCode === 'INVALID_QR' ||
                        flowErrorCode === 'EXPIRED_QR' ||
                        flowErrorCode === 'NON_QUEUESMART_QR' ? (
                        <button
                          type="button"
                          onClick={handleOpenScanner}
                          disabled={!canOpenScanner}
                          className="inline-flex items-center gap-1 px-sm py-xs rounded-sm border border-border bg-background font-label text-body-md text-on-surface hover:bg-surface disabled:opacity-50"
                        >
                          <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Scan Again</span>
                        </button>
                      ) : null
                    }
                  />

                  <QrScanner
                    active={scannerOpen}
                    loading={lookingUp}
                    disabled={!canOpenScanner}
                    onStart={handleOpenScanner}
                    onScan={handleLookupQr}
                    onClose={handleCloseScanner}
                  />

                  {/* Manual-code fallback */}
                  <form
                    onSubmit={handleManualSubmit}
                    className="w-full pt-md border-t border-border flex flex-col gap-xs"
                  >
                    <label htmlFor="manual-qr-code" className="font-label text-label-md text-muted">
                      Can&apos;t scan? Enter QueueSmart QR code
                    </label>
                    <div className="flex items-center gap-xs">
                      <input
                        id="manual-qr-code"
                        type="text"
                        placeholder="QS1:..."
                        value={manualCode}
                        onChange={(e) => {
                          setManualCode(e.target.value);
                          if (flowError) setFlowError('');
                        }}
                        disabled={!canOpenScanner}
                        className="flex-1 h-[44px] px-md rounded-md bg-surface border border-border text-body-md text-on-surface placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none disabled:bg-background disabled:opacity-60"
                      />
                      <button
                        type="submit"
                        disabled={!canOpenScanner}
                        className="inline-flex items-center justify-center h-[44px] px-md rounded-md bg-surface text-primary border border-primary font-label text-label-md hover:bg-primary-soft disabled:bg-disabled disabled:text-on-disabled disabled:border-border disabled:cursor-not-allowed shrink-0"
                      >
                        {lookingUp ? 'Checking...' : 'Verify'}
                      </button>
                    </div>
                  </form>

                  <p className="w-full text-center font-body text-xs text-muted">
                    Location and camera are used only to verify your 25m branch check-in. See{' '}
                    <Link to="/privacy" className="text-primary font-label hover:underline">
                      Privacy Policy
                    </Link>
                    .
                  </p>
                </section>
              )}

              {/* STEP 2: Branch Services & Counters after QR scan */}
              {scannedBranch && (
                <section aria-label="Branch services and counters" className="flex flex-col gap-md">
                  <div className="bg-surface border border-border rounded-lg p-md flex flex-col gap-sm">
                    <div className="flex flex-wrap items-center justify-between gap-sm">
                      <div className="flex items-center gap-xs min-w-0">
                        <Building2 className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
                        <span className="font-title text-title-md text-on-surface truncate">
                          {scannedBranch.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-xs shrink-0">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success-soft text-success font-label text-xs">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          QR verified
                        </span>
                        <ConnectionBadge orgId={scannedBranch.org_id} />
                      </div>
                    </div>
                    {geofence && <DistanceMeter geofence={geofence} />}
                  </div>

                  <AlertBanner
                    variant="error"
                    title="Could not join queue"
                    message={flowError}
                    action={
                      flowErrorCode === 'INVALID_QR' || flowErrorCode === 'EXPIRED_QR' ? (
                        <button
                          type="button"
                          onClick={() => handleResetToScanner(true)}
                          className="inline-flex items-center gap-1 px-sm py-xs rounded-sm border border-border bg-background font-label text-body-md text-on-surface hover:bg-surface"
                        >
                          <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Scan Again</span>
                        </button>
                      ) : flowErrorCode === 'OUT_OF_RANGE' || flowErrorCode === 'LOW_GPS_ACCURACY' ? (
                        <button
                          type="button"
                          onClick={() => {
                            liveLocation.forceRefresh();
                          }}
                          className="inline-flex items-center gap-1 px-sm py-xs rounded-sm border border-border bg-background font-label text-body-md text-on-surface hover:bg-surface"
                        >
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {flowErrorCode === 'OUT_OF_RANGE' ? 'Recheck location' : 'Retry GPS'}
                          </span>
                        </button>
                      ) : null
                    }
                  />

                  <div className="flex flex-col gap-sm">
                    <h2 className="font-title text-title-md text-on-surface">
                      Available Services &amp; Counters
                    </h2>
                    {refreshingBranch ? (
                      <ServiceListSkeleton count={(scannedBranch.services || []).length || 3} />
                    ) : (scannedBranch.services || []).length === 0 ? (
                      <div className="bg-surface border border-border rounded-lg p-md text-center font-body text-body-md text-muted">
                        No services configured for this branch right now.
                      </div>
                    ) : (
                      (scannedBranch.services || []).map((svc) => (
                        <div
                          key={svc.service}
                          className={
                            preferredService === svc.service
                              ? 'rounded-lg ring-2 ring-primary ring-offset-2'
                              : ''
                          }
                        >
                          <ServiceCard
                            service={svc.service}
                            label={svc.label}
                            prefix={svc.prefix}
                            waiting={svc.waiting}
                            estimatedWaitSeconds={svc.estimated_wait_seconds}
                            estimatedWaitMinutes={svc.estimated_wait_minutes}
                            counters={svc.counters}
                            actionLabel="Join queue"
                            joining={joiningService === svc.service}
                            disabled={Boolean(joiningService)}
                            onJoin={(serviceKey) => handleJoinService(serviceKey)}
                          />
                        </div>
                      ))
                    )}
                  </div>
                </section>
              )}
            </>
          )}
        </main>
        <Footer compact />
      </div>
    </div>
  );
}
