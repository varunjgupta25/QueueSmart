import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Camera, MapPin, RefreshCw } from 'lucide-react';
import { getMyToken, getOrgs, joinQueue } from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { CheckInSteps } from '../../components/CheckInSteps';
import { DistanceMeter } from '../../components/DistanceMeter';
import { Navbar } from '../../components/Navbar';
import { QrScanner } from '../../components/QrScanner';
import { SimulateLocationPanel } from '../../components/SimulateLocationPanel';
import { useLocation } from '../../hooks/useLocation';
import { unlockAlertAudio } from '../../utils/alerts';
import { getServiceLabel } from '../../utils/formatters';
import { evaluateGeofence } from '../../utils/geo';

export function UserCheckInPage() {
  const { user, logout } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const orgIdParam = searchParams.get('org') || '';
  const serviceParam = searchParams.get('service') || 'cash';

  const [org, setOrg] = useState(null);
  const [loadingOrg, setLoadingOrg] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [joinErrorCode, setJoinErrorCode] = useState('');

  // Dev-only location simulation override (unused in production builds)
  const [simOverride, setSimOverride] = useState(null);

  const liveLocation = useLocation({ autoStart: true });

  const effectiveStatus = simOverride ? 'granted' : liveLocation.status;
  const effectiveCoords = simOverride ? simOverride.coords : liveLocation.coords;
  const effectiveAccuracy = simOverride ? simOverride.accuracy : liveLocation.accuracy;

  const loadCheckInContext = useCallback(async () => {
    setLoadingOrg(true);
    setLoadError('');
    try {
      const [orgs, existingToken] = await Promise.all([getOrgs(), getMyToken()]);
      if (existingToken) {
        navigate('/user/token', { replace: true });
        return;
      }
      const matched =
        (orgIdParam ? orgs.find((o) => o.id === orgIdParam) : null) || orgs[0] || null;
      setOrg(matched);
      if (!matched) {
        setLoadError('Selected branch could not be found.');
      }
    } catch (err) {
      setLoadError(getErrorMessage(err, 'Unable to load branch details.'));
    } finally {
      setLoadingOrg(false);
    }
  }, [orgIdParam, navigate]);

  useEffect(() => {
    loadCheckInContext();
  }, [loadCheckInContext]);

  const geofence = useMemo(() => {
    if (effectiveStatus !== 'granted' || !effectiveCoords || !org) return null;
    return evaluateGeofence({
      userCoords: effectiveCoords,
      accuracy: effectiveAccuracy,
      org,
    });
  }, [effectiveStatus, effectiveCoords, effectiveAccuracy, org]);

  const locationGranted = effectiveStatus === 'granted' && Boolean(effectiveCoords);
  const locationBlocked =
    effectiveStatus === 'denied' ||
    effectiveStatus === 'insecure' ||
    effectiveStatus === 'unavailable';
  const canAttemptScan = Boolean(locationGranted && geofence && !geofence.isClearlyOutside);

  const steps = useMemo(() => {
    const step1Status = locationGranted
      ? 'done'
      : locationBlocked
        ? 'blocked'
        : 'current';

    const step2Status = !locationGranted
      ? 'pending'
      : geofence?.isClearlyOutside
        ? 'current'
        : 'done';

    const step3Status = !locationGranted
      ? 'pending'
      : geofence?.isClearlyOutside
        ? 'blocked'
        : 'current';

    return [
      { id: 'location', label: '1. Allow location', status: step1Status },
      { id: 'range', label: '2. Get within range', status: step2Status },
      { id: 'qr', label: '3. Scan entrance QR', status: step3Status },
    ];
  }, [locationGranted, locationBlocked, geofence]);

  const submitJoin = useCallback(
    async (qrToken) => {
      if (!org || !effectiveCoords || joining) return;
      unlockAlertAudio();
      setJoining(true);
      setJoinError('');
      setJoinErrorCode('');

      try {
        await joinQueue({
          org_id: org.id,
          service: serviceParam,
          lat: effectiveCoords.lat,
          lng: effectiveCoords.lng,
          qr_token: qrToken,
        });
        setScannerOpen(false);
        navigate('/user/token', { replace: true });
      } catch (err) {
        if (err?.code === 'ALREADY_IN_QUEUE') {
          setScannerOpen(false);
          navigate('/user/token', { replace: true });
          return;
        }
        const code = err?.code || '';
        setJoinErrorCode(code);
        if (code === 'INVALID_QR' || code === 'EXPIRED_QR') {
          setScannerOpen(false);
          setManualCode('');
        }
        setJoinError(getErrorMessage(err, 'Could not join, try again.'));
      } finally {
        setJoining(false);
      }
    },
    [org, effectiveCoords, joining, serviceParam, navigate]
  );

  const handleManualSubmit = (e) => {
    e.preventDefault();
    unlockAlertAudio();
    const trimmed = manualCode.trim();
    if (!trimmed) {
      setJoinError('Please enter the entrance code shown at the branch.');
      return;
    }
    submitJoin(trimmed);
  };

  const handleOpenScanner = () => {
    unlockAlertAudio();
    setJoinError('');
    setJoinErrorCode('');
    setScannerOpen(true);
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <div className="min-h-screen w-full max-w-[390px] mx-auto flex flex-col">
        <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart" />

        <main className="flex-1 px-md py-lg flex flex-col gap-md pb-2xl">
          <header className="flex items-center gap-sm">
            <Link
              to="/user"
              aria-label="Back to services"
              className="inline-flex items-center justify-center w-[44px] h-[44px] rounded-md bg-surface text-on-surface border border-border hover:bg-background shrink-0"
            >
              <ArrowLeft className="w-6 h-6" aria-hidden="true" />
            </Link>
            <div className="min-w-0">
              <h1 className="font-headline text-headline-md text-on-surface">
                Check in to join
              </h1>
              <p className="font-body text-body-md text-muted truncate">
                {org ? `${org.name} · ${getServiceLabel(serviceParam)}` : 'Loading branch...'}
              </p>
            </div>
          </header>

          {loadingOrg ? (
            <div className="flex flex-col gap-md">
              <div className="h-32 rounded-lg bg-surface border border-border animate-pulse" />
              <div className="h-56 rounded-lg bg-surface border border-border animate-pulse" />
            </div>
          ) : !org ? (
            <div className="bg-surface border border-border rounded-lg p-lg flex flex-col gap-md text-center">
              <AlertBanner variant="error" title="Branch unavailable" message={loadError} />
              <Link
                to="/user"
                className="inline-flex items-center justify-center h-[48px] px-lg rounded-md bg-primary text-on-primary font-label text-label-lg"
              >
                Pick a branch
              </Link>
            </div>
          ) : (
            <>
              <CheckInSteps steps={steps} />

              {/* Step 1 / Location Permission States */}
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

              {/* Step 2 & 3: Distance Meter + QR Scanner + Manual Code Fallback */}
              {locationGranted && (
                <section
                  aria-label="Distance and QR check-in"
                  className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col items-center gap-md"
                >
                  <DistanceMeter geofence={geofence} />

                  <AlertBanner
                    variant="error"
                    title="Check-in error"
                    message={joinError}
                    className="w-full"
                    action={
                      joinErrorCode === 'OUT_OF_RANGE' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSimOverride(null);
                            liveLocation.retry();
                          }}
                          className="inline-flex items-center gap-1 px-sm py-xs rounded-sm border border-border bg-background font-label text-body-md text-on-surface hover:bg-surface"
                        >
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Recheck location</span>
                        </button>
                      ) : joinErrorCode === 'INVALID_QR' || joinErrorCode === 'EXPIRED_QR' ? (
                        <button
                          type="button"
                          onClick={handleOpenScanner}
                          disabled={!canAttemptScan || joining}
                          className="inline-flex items-center gap-1 px-sm py-xs rounded-sm border border-border bg-background font-label text-body-md text-on-surface hover:bg-surface disabled:opacity-50"
                        >
                          <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Rescan QR</span>
                        </button>
                      ) : null
                    }
                  />

                  {!scannerOpen ? (
                    <button
                      type="button"
                      onClick={handleOpenScanner}
                      disabled={!canAttemptScan || joining}
                      className="inline-flex items-center justify-center gap-xs w-full h-[48px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change disabled:bg-disabled disabled:text-on-disabled disabled:cursor-not-allowed"
                    >
                      <Camera className="w-5 h-5 shrink-0" aria-hidden="true" />
                      <span className="font-label text-label-lg">
                        {joining ? 'Checking in...' : 'Scan entrance QR'}
                      </span>
                    </button>
                  ) : (
                    <QrScanner
                      active={scannerOpen && !joining}
                      onScan={(code) => submitJoin(code)}
                      onClose={() => setScannerOpen(false)}
                    />
                  )}

                  {/* Manual-code fallback (only when within/near range) */}
                  <form
                    onSubmit={handleManualSubmit}
                    className="w-full pt-md border-t border-border flex flex-col gap-xs"
                  >
                    <label htmlFor="manual-qr-code" className="font-label text-label-md text-muted">
                      Can&apos;t scan? Enter code
                    </label>
                    <div className="flex items-center gap-xs">
                      <input
                        id="manual-qr-code"
                        type="text"
                        placeholder="Entrance QR code"
                        value={manualCode}
                        onChange={(e) => {
                          setManualCode(e.target.value);
                          if (joinError) setJoinError('');
                        }}
                        disabled={!canAttemptScan || joining}
                        className="flex-1 h-[44px] px-md rounded-md bg-surface border border-border text-body-md text-on-surface placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none disabled:bg-background disabled:opacity-60"
                      />
                      <button
                        type="submit"
                        disabled={!canAttemptScan || joining}
                        className="inline-flex items-center justify-center h-[44px] px-md rounded-md bg-surface text-primary border border-primary font-label text-label-md hover:bg-primary-soft disabled:bg-disabled disabled:text-on-disabled disabled:border-border disabled:cursor-not-allowed shrink-0"
                      >
                        {joining ? 'Joining...' : 'Submit'}
                      </button>
                    </div>
                  </form>
                </section>
              )}
            </>
          )}
        </main>
      </div>

      {import.meta.env.DEV && (
        <SimulateLocationPanel
          org={org}
          activePresetId={simOverride?.id || null}
          onSelectPreset={(preset) => {
            unlockAlertAudio();
            setSimOverride(preset);
          }}
        />
      )}
    </div>
  );
}
