import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { Maximize2, Minimize2, Pause, Play, RefreshCw } from 'lucide-react';
import { getOrgQr, getOrgs } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { CircularProgress } from '../../components/CircularProgress';
import { Footer } from '../../components/Footer';
import { LiveBadge } from '../../components/LiveBadge';
import { Navbar } from '../../components/Navbar';
import { useWakeLock } from '../../hooks/useWakeLock';
import { STAFF_NAV_LINKS } from './OrgCounterPage';

function getRetryDelayMs(attempt) {
  return Math.min(30000, 1000 * 2 ** attempt);
}

export function OrgEntranceQrPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [qrState, setQrState] = useState(null); // { qr_token, expires_in, expiresAt }
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reconnecting, setReconnecting] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pausedForInspect, setPausedForInspect] = useState(false);

  const kioskRef = useRef(null);
  const refreshTimerRef = useRef(null);
  const retryTimerRef = useRef(null);
  const retryAttemptRef = useRef(0);
  const mountedRef = useRef(true);
  const pausedRef = useRef(false);
  const pendingQrRef = useRef(null);

  const fullscreenSupported =
    typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);

  useWakeLock(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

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
        if (!active) return;
        setOrgs(list);
        if (list.length > 0) {
          setSelectedOrgId(list[0].id);
        } else {
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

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

  const fetchQr = useCallback(
    async (orgId) => {
      if (!orgId || !mountedRef.current) return;
      clearScheduledTimers();

      try {
        const res = await getOrgQr(orgId);
        if (!mountedRef.current) return;

        const expiresIn = Math.max(10, Number(res.expires_in) || 60);
        const expiresAt = Date.now() + expiresIn * 1000;
        retryAttemptRef.current = 0;

        const nextQr = {
          qr_token: res.qr_token,
          expires_in: expiresIn,
          expiresAt,
        };
        if (pausedRef.current) {
          pendingQrRef.current = nextQr;
        } else {
          setQrState(nextQr);
          setSecondsLeft(expiresIn);
        }
        setReconnecting(false);
        setLoading(false);

        const refreshDelayMs = Math.max(1000, (expiresIn - 5) * 1000);
        refreshTimerRef.current = setTimeout(() => {
          fetchQr(orgId);
        }, refreshDelayMs);
      } catch {
        if (!mountedRef.current) return;
        setLoading(false);
        setReconnecting(true);
        const delayMs = getRetryDelayMs(retryAttemptRef.current);
        retryAttemptRef.current += 1;
        retryTimerRef.current = setTimeout(() => {
          fetchQr(orgId);
        }, delayMs);
      }
    },
    [clearScheduledTimers]
  );

  useEffect(() => {
    if (!selectedOrgId) return undefined;
    setLoading(true);
    setQrState(null);
    setReconnecting(false);
    retryAttemptRef.current = 0;
    fetchQr(selectedOrgId);

    return () => {
      clearScheduledTimers();
    };
  }, [selectedOrgId, fetchQr, clearScheduledTimers]);

  useEffect(() => {
    if (!qrState?.expiresAt) return undefined;
    const tick = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((qrState.expiresAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
    }, 1000);
    return () => clearInterval(tick);
  }, [qrState?.expiresAt]);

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
    navigate('/org/login', { replace: true });
  };

  const handleToggleInspectPause = () => {
    const nextPaused = !pausedForInspect;
    pausedRef.current = nextPaused;
    setPausedForInspect(nextPaused);
    if (!nextPaused && pendingQrRef.current) {
      const pending = pendingQrRef.current;
      pendingQrRef.current = null;
      const remaining = Math.max(0, Math.ceil((pending.expiresAt - Date.now()) / 1000));
      if (remaining > 5) {
        setQrState(pending);
        setSecondsLeft(remaining);
      } else {
        fetchQr(selectedOrgId);
      }
    }
  };

  const selectedOrg = orgs.find((o) => o.id === selectedOrgId) || null;
  const isOverdue = Boolean(qrState && secondsLeft <= 0);
  const showValidQr = Boolean(qrState);

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      <Navbar
        user={user}
        onLogout={handleLogout}
        subtitle="QueueSmart Staff Portal"
        desktop
        navLinks={STAFF_NAV_LINKS}
      />

      <main
        ref={kioskRef}
        className="flex-1 w-full max-w-[1280px] mx-auto px-lg sm:px-xl py-lg sm:py-xl flex flex-col items-center justify-between gap-lg bg-background"
      >
        <header className="w-full flex flex-wrap items-center justify-between gap-md">
          <div className="flex flex-wrap items-center gap-md">
            <div className="flex flex-col">
              <h1 className="font-headline text-headline-md text-on-surface">
                {selectedOrg?.name || 'Entrance QR Display'}
              </h1>
              <span className="font-body text-body-md text-muted">
                Entrance check-in kiosk · Refreshes every 60s
                {selectedOrg
                  ? ` · ${selectedOrg.radius_m ?? 25}m geofence (${Number(selectedOrg.lat).toFixed(4)}, ${Number(selectedOrg.lng).toFixed(4)})`
                  : ''}
              </span>
            </div>

            {orgs.length > 1 && (
              <select
                id="kiosk-branch-select"
                name="org_id"
                aria-label="Branch"
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="h-[40px] px-md rounded-md bg-surface border border-border text-body-md font-medium text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              >
                {orgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-sm">
            {reconnecting ? (
              <span
                role="status"
                className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-surface border border-warning/40 text-warning font-label text-label-md"
              >
                <span className="w-2.5 h-2.5 rounded-full bg-warning animate-pulse" />
                <span>Reconnecting...</span>
              </span>
            ) : (
              <LiveBadge large ariaLabel="Live QR rotation active" />
            )}

            <button
              type="button"
              onClick={handleToggleInspectPause}
              className={`inline-flex items-center gap-xs h-[40px] px-md rounded-md border font-label text-label-md ${
                pausedForInspect
                  ? 'bg-primary-soft border-primary text-primary'
                  : 'bg-surface border-border text-on-surface hover:bg-background'
              }`}
            >
              {pausedForInspect ? (
                <>
                  <Play className="w-4 h-4" aria-hidden="true" />
                  <span>Resume rotation</span>
                </>
              ) : (
                <>
                  <Pause className="w-4 h-4" aria-hidden="true" />
                  <span>Pause rotation</span>
                </>
              )}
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

        <section aria-label="Entrance check-in QR code" className="my-auto w-full max-w-lg">
          <article className="bg-surface border border-border rounded-lg p-xl sm:p-2xl shadow-sm flex flex-col items-center text-center gap-lg">
            <h2 className="font-display text-display-lg-mobile sm:text-display-lg text-on-surface">
              Scan to check in
            </h2>

            {loading ? (
              <div className="w-[296px] h-[296px] rounded-lg bg-background border border-border animate-pulse" />
            ) : showValidQr ? (
              <>
                <div className="p-lg bg-surface border-2 border-on-surface rounded-lg">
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
                    progress={secondsLeft / (qrState.expires_in || 60)}
                    strokeColor={secondsLeft <= 10 ? '#A56A07' : '#1D4ED8'}
                    size={80}
                    radius={34}
                    strokeWidth={6}
                  >
                    <span className="font-label text-label-lg text-on-surface tabular-nums">
                      0:{String(secondsLeft).padStart(2, '0')}
                    </span>
                  </CircularProgress>

                  <div className="text-left flex flex-col gap-xs">
                    <p className="font-headline text-headline-md text-on-surface tabular-nums">
                      {pausedForInspect
                        ? 'Rotation paused for inspection'
                        : isOverdue
                          ? 'Rotating code (grace active)...'
                          : `Refreshes in 0:${String(secondsLeft).padStart(2, '0')}`}
                    </p>
                    <p className="font-body text-body-md text-muted">
                      {reconnecting
                        ? 'Refresh failed — retrying while current code remains in grace window.'
                        : pausedForInspect
                          ? 'Resume rotation when done inspecting to display the next code.'
                          : 'This code rotates smoothly before expiry.'}
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <div className="w-full flex flex-col items-center gap-md py-lg">
                <AlertBanner
                  variant="warning"
                  title="Reconnecting..."
                  message="The entrance QR expired and the connection is retrying. Please wait a moment."
                  className="w-full text-left"
                />
                <button
                  type="button"
                  onClick={() => fetchQr(selectedOrgId)}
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
            Visitors can scan this code from the QueueSmart app when within branch range.
          </p>
        </footer>
      </main>
      {!isFullscreen && <Footer />}
    </div>
  );
}
