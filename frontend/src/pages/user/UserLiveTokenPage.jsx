import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, RotateCcw, Ticket, Volume2, VolumeX } from 'lucide-react';
import {
  getMyToken,
  getOrgs,
  leaveQueue,
  skipToken,
  subscribeEvents,
  subscribeQueue,
} from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { CircularProgress } from '../../components/CircularProgress';
import { ConnectionBadge } from '../../components/ConnectionBadge';
import { Navbar } from '../../components/Navbar';
import { TokenCard } from '../../components/TokenCard';
import { GRACE_SECONDS, USE_MOCKS } from '../../config';
import { useWakeLock } from '../../hooks/useWakeLock';
import { playQueueAlertSound, triggerCallVibration } from '../../utils/alerts';
import { formatEstimatedWait, formatTokenNumber, getServiceLabel } from '../../utils/formatters';

const STATUS_RANK = {
  waiting: 1,
  called: 2,
  serving: 2,
  skipped: 3,
  done: 3,
};

function mergeTokenForward(prevToken, nextToken) {
  if (!prevToken) return nextToken;
  if (!nextToken || nextToken.id !== prevToken.id) return prevToken;
  const prevRank = STATUS_RANK[prevToken.status] ?? 0;
  const nextRank = STATUS_RANK[nextToken.status] ?? 0;
  if (nextRank < prevRank) {
    return prevToken;
  }
  return { ...prevToken, ...nextToken };
}

export function UserLiveTokenPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [token, setToken] = useState(null);
  const [orgName, setOrgName] = useState('');
  const [loading, setLoading] = useState(true);
  const [leaving, setLeaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [countdownSeconds, setCountdownSeconds] = useState(GRACE_SECONDS);
  const [turnSoonAlert, setTurnSoonAlert] = useState(null);

  const almostNotifiedRef = useRef(false);
  const calledNotifiedRef = useRef(false);
  const countdownExpiredRef = useRef(false);

  const hasActiveWakeLock = Boolean(
    token && (token.status === 'waiting' || token.status === 'called' || token.status === 'serving')
  );
  useWakeLock(hasActiveWakeLock);

  const loadToken = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      const [myToken, orgs] = await Promise.all([getMyToken(), getOrgs()]);
      setToken(myToken);
      if (myToken) {
        const matchedOrg = orgs.find((o) => o.id === myToken.org_id);
        setOrgName(matchedOrg?.name || 'QueueSmart Branch');
      }
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to load your token.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadToken();
  }, [loadToken]);

  const tokenId = token?.id;
  const tokenOrgId = token?.org_id;
  const tokenService = token?.service;

  useEffect(() => {
    if (!tokenId || !tokenOrgId || !tokenService) return undefined;

    const unsubscribeQueue = subscribeQueue(tokenOrgId, tokenService, ({ tokens }) => {
      // Privacy rule: extract ONLY the current user's own token; ignore all other users' details.
      const ownUpdate = tokens.find((t) => t.id === tokenId);
      if (ownUpdate) {
        setToken((prev) =>
          mergeTokenForward(prev, {
            id: ownUpdate.id,
            org_id: ownUpdate.org_id,
            service: ownUpdate.service,
            number: ownUpdate.number,
            status: ownUpdate.status,
            position: ownUpdate.position,
            eta_minutes: ownUpdate.eta_minutes,
            estimated_wait_minutes:
              ownUpdate.estimated_wait_minutes ?? ownUpdate.eta_minutes,
            estimated_wait_seconds:
              typeof ownUpdate.estimated_wait_seconds === 'number'
                ? ownUpdate.estimated_wait_seconds
                : undefined,
            avg_service_seconds:
              typeof ownUpdate.avg_service_seconds === 'number'
                ? ownUpdate.avg_service_seconds
                : prev?.avg_service_seconds,
            counter: ownUpdate.counter,
            joined_at: ownUpdate.joined_at,
          })
        );
        getMyToken()
          .then((fresh) => {
            if (fresh && fresh.id === tokenId) {
              setToken((prev) => mergeTokenForward(prev, fresh));
            }
          })
          .catch(() => {});
      } else {
        setToken((prev) => {
          if (prev && (prev.status === 'called' || prev.status === 'serving')) {
            getMyToken()
              .then((latest) => {
                if (!latest) {
                  setToken((curr) =>
                    curr && curr.id === tokenId && curr.status !== 'skipped'
                      ? { ...curr, status: 'done', position: null, eta_minutes: 0 }
                      : curr
                  );
                }
              })
              .catch(() => {});
          }
          return prev;
        });
      }
    });

    const unsubscribeEvents = subscribeEvents(tokenOrgId, (evt) => {
      if (evt.event === 'resync') {
        if (evt.myToken && evt.myToken.id === tokenId) {
          setToken((prev) => mergeTokenForward(prev, evt.myToken));
        } else if (evt.myToken === null) {
          setToken((prev) => {
            if (prev && (prev.status === 'called' || prev.status === 'serving')) {
              return { ...prev, status: 'done', position: null, eta_minutes: 0 };
            }
            return null;
          });
        }
        return;
      }

      if (evt.token_id !== tokenId) {
        return;
      }

      if (evt.event === 'your_turn_soon') {
        setTurnSoonAlert({ eta_minutes: evt.eta_minutes });
        setToken((prev) => {
          if (!prev || prev.status !== 'waiting') return prev;
          return {
            ...prev,
            eta_minutes: typeof evt.eta_minutes === 'number' ? evt.eta_minutes : prev.eta_minutes,
          };
        });
      } else if (evt.event === 'called') {
        setTurnSoonAlert(null);
        setToken((prev) =>
          mergeTokenForward(prev, {
            id: tokenId,
            status: 'called',
            counter: evt.counter ?? prev?.counter ?? '1',
            position: 0,
            eta_minutes: 0,
          })
        );
      } else if (evt.event === 'skipped') {
        setTurnSoonAlert(null);
        setToken((prev) =>
          mergeTokenForward(prev, {
            id: tokenId,
            status: 'skipped',
            position: null,
            eta_minutes: 0,
          })
        );
      }
    });

    return () => {
      unsubscribeQueue();
      unsubscribeEvents();
    };
  }, [tokenId, tokenOrgId, tokenService]);

  const isAlmostTurn = Boolean(
    token &&
      token.status === 'waiting' &&
      (turnSoonAlert !== null ||
        (typeof token.position === 'number' && token.position > 0 && token.position <= 3) ||
        (typeof token.eta_minutes === 'number' && token.eta_minutes <= 10))
  );

  useEffect(() => {
    if (isAlmostTurn && !almostNotifiedRef.current) {
      almostNotifiedRef.current = true;
      if (soundEnabled) {
        playQueueAlertSound('soon');
      }
    } else if (!isAlmostTurn) {
      almostNotifiedRef.current = false;
    }
  }, [isAlmostTurn, soundEnabled]);

  useEffect(() => {
    if (token?.status === 'called') {
      if (!calledNotifiedRef.current) {
        calledNotifiedRef.current = true;
        countdownExpiredRef.current = false;
        setCountdownSeconds(GRACE_SECONDS);
        if (soundEnabled) {
          playQueueAlertSound('called');
        }
        triggerCallVibration();
      }
    } else {
      calledNotifiedRef.current = false;
    }
  }, [token?.status, soundEnabled]);

  useEffect(() => {
    if (token?.status !== 'called') return undefined;
    if (countdownSeconds <= 0) {
      if (!countdownExpiredRef.current && token.counter) {
        countdownExpiredRef.current = true;
        if (USE_MOCKS) {
          skipToken(token.counter, token.org_id).catch(() => {
            setToken((prev) => (prev ? { ...prev, status: 'skipped' } : prev));
          });
        } else {
          // Backend sweep loop auto-skips overdue called tokens and broadcasts 'skipped';
          // reconcile via getMyToken in case the sweep occurs just after 120s.
          setTimeout(() => {
            getMyToken()
              .then((latest) => {
                if (!latest) {
                  setToken((prev) =>
                    prev && prev.status === 'called' ? { ...prev, status: 'skipped' } : prev
                  );
                }
              })
              .catch(() => {});
          }, 6000);
        }
      }
      return undefined;
    }

    const timer = setInterval(() => {
      setCountdownSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [token?.status, token?.counter, token?.org_id, countdownSeconds]);

  const handleLeave = async () => {
    setLeaving(true);
    setErrorMessage('');
    try {
      await leaveQueue();
      navigate('/user', { replace: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Could not leave the queue.'));
    } finally {
      setLeaving(false);
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background text-on-surface font-body">
        <div className="min-h-screen w-full max-w-[390px] mx-auto flex flex-col">
          <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart" />
          <main className="flex-1 px-md py-lg flex flex-col gap-md">
            <div className="h-80 rounded-lg bg-surface border border-border animate-pulse" />
            <div className="h-16 rounded-lg bg-surface border border-border animate-pulse" />
          </main>
        </div>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="min-h-screen bg-background text-on-surface font-body">
        <div className="min-h-screen w-full max-w-[390px] mx-auto flex flex-col">
          <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart" />
          <main className="flex-1 px-md py-lg flex flex-col justify-center gap-md">
            <AlertBanner variant="error" title="Error" message={errorMessage} />
            <div className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col items-center text-center gap-md">
              <div className="w-12 h-12 rounded-full bg-primary-soft text-primary flex items-center justify-center">
                <Ticket className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-xs">
                <h1 className="font-headline text-headline-md text-on-surface">
                  No active token
                </h1>
                <p className="font-body text-body-md text-muted">
                  Pick a branch and service to check in at the entrance.
                </p>
              </div>
              <Link
                to="/user"
                className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary font-label text-label-lg"
              >
                Choose a service
              </Link>
            </div>
          </main>
        </div>
      </div>
    );
  }

  const displayToken = formatTokenNumber(token);

  if (token.status === 'called' || token.status === 'serving') {
    const mins = Math.floor(countdownSeconds / 60);
    const secs = String(countdownSeconds % 60).padStart(2, '0');

    return (
      <div className="min-h-screen bg-success text-on-primary font-body">
        <main className="min-h-screen w-full max-w-[390px] mx-auto px-md py-xl flex flex-col justify-center gap-lg">
          <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col items-center text-center gap-lg text-on-surface">
            <div className="w-full flex justify-end">
              <ConnectionBadge orgId={token.org_id} />
            </div>

            <div
              className="w-14 h-14 rounded-full bg-success text-on-primary flex items-center justify-center"
              aria-hidden="true"
            >
              <Check className="w-7 h-7" />
            </div>

            <div className="flex flex-col gap-xs">
              <h1 className="font-headline text-headline-lg text-success">
                Your turn, Counter {token.counter ?? 1}
              </h1>
              <p className="font-body text-body-md text-muted">{orgName}</p>
            </div>

            <div className="w-full py-md px-lg rounded-md bg-background border border-border">
              <p className="font-body text-body-md text-muted mb-xs">Token</p>
              <p className="font-display text-display-lg text-on-surface tabular-nums">
                {displayToken}
              </p>
              <p className="font-body text-body-md text-muted mt-xs">
                {getServiceLabel(token.service)}
              </p>
            </div>

            <div className="flex flex-col items-center gap-sm">
              <CircularProgress
                progress={countdownSeconds / GRACE_SECONDS}
                strokeColor={countdownSeconds <= 30 ? '#DC2626' : '#12883E'}
                size={112}
                radius={48}
                strokeWidth={8}
              >
                <span className="font-headline text-headline-md text-on-surface tabular-nums">
                  {mins}:{secs}
                </span>
              </CircularProgress>
              <p className="font-body text-body-md text-muted text-pretty">
                Please reach Counter {token.counter ?? 1} within 2 minutes or your token will be
                skipped.
              </p>
            </div>

            <AlertBanner variant="error" message={errorMessage} className="w-full text-left" />

            <button
              type="button"
              onClick={handleLeave}
              disabled={leaving}
              className="inline-flex items-center justify-center min-h-[44px] px-md text-danger hover:underline rounded-md font-label text-label-md"
            >
              {leaving ? 'Leaving queue...' : "Can't make it? Leave queue"}
            </button>
          </article>
        </main>
      </div>
    );
  }

  if (token.status === 'skipped') {
    return (
      <div className="min-h-screen bg-background text-on-surface font-body">
        <div className="min-h-screen w-full max-w-[390px] mx-auto flex flex-col">
          <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart" />
          <main className="flex-1 px-md py-lg flex flex-col justify-center gap-md">
            <AlertBanner variant="error" message={errorMessage} />
            <article className="bg-surface border border-danger rounded-lg p-lg shadow-sm flex flex-col items-center text-center gap-md">
              <div className="w-12 h-12 rounded-full bg-surface border border-danger text-danger flex items-center justify-center">
                <RotateCcw className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-xs">
                <h1 className="font-headline text-headline-md text-danger">You were skipped</h1>
                <p className="font-body text-body-md text-muted text-pretty">
                  Token {displayToken} ({getServiceLabel(token.service)}) missed its turn window.
                  Check in again at the branch entrance to rejoin.
                </p>
              </div>
              <Link
                to={`/user/checkin?org=${encodeURIComponent(token.org_id)}&service=${encodeURIComponent(
                  token.service
                )}`}
                className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:opacity-95"
              >
                Rejoin queue
              </Link>
              <Link
                to="/user"
                className="inline-flex items-center justify-center min-h-[44px] px-md text-primary font-label text-label-md hover:underline"
              >
                Pick another service
              </Link>
            </article>
          </main>
        </div>
      </div>
    );
  }

  if (token.status === 'done') {
    return (
      <div className="min-h-screen bg-background text-on-surface font-body">
        <div className="min-h-screen w-full max-w-[390px] mx-auto flex flex-col">
          <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart" />
          <main className="flex-1 px-md py-lg flex flex-col justify-center gap-md">
            <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col items-center text-center gap-md">
              <div className="w-12 h-12 rounded-full bg-success text-on-primary flex items-center justify-center">
                <Check className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-xs">
                <h1 className="font-headline text-headline-md text-on-surface">
                  Service completed
                </h1>
                <p className="font-body text-body-md text-muted">
                  Token {displayToken} has been marked done. Thank you for visiting!
                </p>
              </div>
              <Link
                to="/user"
                className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary font-label text-label-lg"
              >
                Join another queue
              </Link>
            </article>
          </main>
        </div>
      </div>
    );
  }

  const etaForBanner =
    turnSoonAlert?.eta_minutes ?? token.estimated_wait_minutes ?? token.eta_minutes;
  const formattedWaitBanner = formatEstimatedWait({
    ...token,
    eta_minutes: etaForBanner,
    estimated_wait_minutes: etaForBanner,
  });

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <div className="min-h-screen w-full max-w-[390px] mx-auto flex flex-col">
        <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart" />

        <main className="flex-1 px-md py-lg flex flex-col gap-md">
          <header className="flex items-center justify-between gap-sm">
            <div className="flex items-center gap-xs min-w-0">
              <Link
                to="/user"
                aria-label="Back to services"
                className="inline-flex items-center justify-center w-[40px] h-[40px] rounded-md bg-surface text-on-surface border border-border hover:bg-background shrink-0"
              >
                <ArrowLeft className="w-5 h-5" aria-hidden="true" />
              </Link>
              <div className="min-w-0">
                <p className="font-label text-label-md text-on-surface truncate">{orgName}</p>
                <p className="font-body text-body-md text-muted">Live queue updates</p>
              </div>
            </div>
            <ConnectionBadge orgId={token.org_id} />
          </header>

          {isAlmostTurn && (
            <AlertBanner
              variant="warning"
              title="Almost your turn"
              message={`You are ${
                token.position === 1 ? 'next in line' : `#${token.position} in line`
              } (${formattedWaitBanner}). Please head toward the counter.`}
              action={
                <button
                  type="button"
                  onClick={() => setSoundEnabled((prev) => !prev)}
                  aria-label={soundEnabled ? 'Mute alert sound' : 'Unmute alert sound'}
                  className="inline-flex items-center gap-1 h-[36px] px-sm rounded-md bg-background border border-border font-label text-body-md text-on-surface hover:bg-surface"
                >
                  {soundEnabled ? (
                    <>
                      <Volume2 className="w-4 h-4 text-primary" aria-hidden="true" />
                      <span>Sound</span>
                    </>
                  ) : (
                    <>
                      <VolumeX className="w-4 h-4 text-muted" aria-hidden="true" />
                      <span>Muted</span>
                    </>
                  )}
                </button>
              }
            />
          )}

          <AlertBanner variant="error" title="Error" message={errorMessage} />

          <TokenCard token={token} leaving={leaving} onLeave={handleLeave} />

          <div className="bg-primary-soft border border-primary/20 rounded-lg p-md flex items-center justify-between gap-sm">
            <p className="font-body text-body-md text-on-surface text-pretty">
              This card updates automatically when counters call the next token.
            </p>
          </div>
        </main>
      </div>
    </div>
  );
}
