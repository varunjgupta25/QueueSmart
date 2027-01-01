import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import {
  callNext,
  completeToken,
  getCounters,
  getOrgQueue,
  getOrgs,
  getServiceCatalog,
  recallToken,
  skipToken,
  subscribeEvents,
  subscribeQueue,
} from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { ConnectionBadge } from '../../components/ConnectionBadge';
import { CounterPanel } from '../../components/CounterPanel';
import { CounterQrCard } from '../../components/CounterQrCard';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { QueueList } from '../../components/QueueList';
import { CounterWorkspaceSkeleton } from '../../components/Skeletons';
import { SyncStatusText } from '../../components/SyncStatusText';
import { useAutoSyncWithLocation } from '../../hooks/useAutoSyncWithLocation';
import { formatCounterLabel, formatTokenNumber, getServiceLabel } from '../../utils/formatters';

const COUNTER_STORAGE_KEY = 'queuesmart_staff_counter_id';

export function getStaffNavLinks(role) {
  if (role === 'manager' || role === 'admin') {
    return [
      { to: '/manager', label: 'Dashboard', end: true },
      { to: '/counter', label: 'Counter' },
      { to: '/manager/entrance-qr', label: 'Entrance QR' },
    ];
  }
  return [{ to: '/counter', label: 'Counter' }];
}

export function OrgCounterPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [counters, setCounters] = useState([]);
  const [serviceCatalog, setServiceCatalog] = useState([]);
  const [selectedCounterId, setSelectedCounterId] = useState(() => {
    try {
      return sessionStorage.getItem(COUNTER_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [queueTokens, setQueueTokens] = useState([]);

  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [actionLoading, setActionLoading] = useState('');
  const [toast, setToast] = useState(null);

  const actionLockRef = useRef(false);

  const showToast = useCallback((variant, message) => {
    setToast({ variant, message });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    let active = true;
    setLoadingInit(true);
    getOrgs()
      .then((orgList) => {
        if (!active) return;
        setOrgs(orgList);
        if (orgList.length > 0) {
          setSelectedOrgId(orgList[0].id);
        }
      })
      .catch((err) => {
        if (active) showToast('error', getErrorMessage(err, 'Failed to load branches.'));
      })
      .finally(() => {
        if (active) setLoadingInit(false);
      });
    return () => {
      active = false;
    };
  }, [showToast]);

  const loadCountersForOrg = useCallback(
    (orgId) => {
      if (!orgId) return Promise.resolve();
      return Promise.all([
        getCounters(orgId),
        getServiceCatalog(orgId).catch(() => []),
      ])
        .then(([list, catalog]) => {
          setCounters(list);
          if (Array.isArray(catalog)) {
            setServiceCatalog(catalog);
          }
          if (list.length > 0) {
            setSelectedCounterId((prev) => {
              const matched = prev && list.some((c) => String(c.id) === String(prev));
              const chosen = matched ? String(prev) : String(list[0].id);
              try {
                sessionStorage.setItem(COUNTER_STORAGE_KEY, chosen);
              } catch {
                // Ignore storage errors
              }
              return chosen;
            });
          } else {
            setSelectedCounterId('');
            setQueueTokens([]);
            try {
              sessionStorage.removeItem(COUNTER_STORAGE_KEY);
            } catch {
              // Ignore storage errors
            }
          }
        })
        .catch((err) => {
          showToast('error', getErrorMessage(err, 'Failed to load counters.'));
        });
    },
    [showToast]
  );

  const selectedCounter =
    counters.find((c) => String(c.id) === String(selectedCounterId)) || null;
  const selectedService = selectedCounter?.service || '';

  const refreshQueueSnapshot = useCallback((orgId, service) => {
    if (!orgId || !service) return Promise.resolve();
    return getOrgQueue(orgId, service)
      .then((tokens) => {
        setQueueTokens(Array.isArray(tokens) ? tokens : []);
      })
      .catch(() => {})
      .finally(() => {
        setLoadingQueue(false);
      });
  }, []);

  const refreshCounterWorkspace = useCallback(async () => {
    if (!selectedOrgId) return;
    await loadCountersForOrg(selectedOrgId);
    if (selectedService) {
      await refreshQueueSnapshot(selectedOrgId, selectedService);
    }
  }, [selectedOrgId, selectedService, loadCountersForOrg, refreshQueueSnapshot]);

  const {
    syncNow,
    syncing,
    lastSyncedAt,
    setLastSyncedAt,
    location: syncLocation,
  } = useAutoSyncWithLocation({
    enabled: Boolean(selectedOrgId),
    onRefresh: refreshCounterWorkspace,
  });

  useEffect(() => {
    if (!selectedOrgId) return undefined;
    setLoadingQueue(true);
    loadCountersForOrg(selectedOrgId).finally(() => {
      setLoadingQueue(false);
      setLastSyncedAt(new Date());
    });
    return undefined;
  }, [selectedOrgId, loadCountersForOrg, setLastSyncedAt]);

  useEffect(() => {
    if (!selectedOrgId) return undefined;
    let active = true;

    const unsubscribeEvents = subscribeEvents(selectedOrgId, (evt) => {
      if (!active) return;
      if (evt.event === 'called') {
        setQueueTokens((prev) =>
          prev.map((t) =>
            t.id === evt.token_id
              ? { ...t, status: 'called', counter: String(evt.counter), position: 0, eta_minutes: 0 }
              : t
          )
        );
      } else if (evt.event === 'skipped') {
        setQueueTokens((prev) =>
          prev.map((t) =>
            t.id === evt.token_id ? { ...t, status: 'skipped', position: null, eta_minutes: 0 } : t
          )
        );
      } else if (evt.event === 'hello') {
        setLoadingQueue(false);
      } else if (evt.event === 'resync') {
        loadCountersForOrg(selectedOrgId);
        if (selectedService) {
          refreshQueueSnapshot(selectedOrgId, selectedService);
        }
      } else if (evt.event === 'queue_update') {
        loadCountersForOrg(selectedOrgId);
      }
    });

    return () => {
      active = false;
      unsubscribeEvents();
    };
  }, [selectedOrgId, selectedService, loadCountersForOrg, refreshQueueSnapshot]);

  useEffect(() => {
    if (!selectedOrgId || !selectedService) return undefined;
    let active = true;
    setLoadingQueue(true);

    getOrgQueue(selectedOrgId, selectedService)
      .then((tokens) => {
        if (active && Array.isArray(tokens)) {
          setQueueTokens(tokens);
        }
      })
      .catch((err) => {
        if (active) showToast('error', getErrorMessage(err, 'Failed to load queue.'));
      })
      .finally(() => {
        if (active) setLoadingQueue(false);
      });

    const unsubscribeQueue = subscribeQueue(selectedOrgId, selectedService, ({ tokens }) => {
      if (!active) return;
      setQueueTokens(tokens);
      setLoadingQueue(false);
    });

    return () => {
      active = false;
      unsubscribeQueue();
    };
  }, [selectedOrgId, selectedService, showToast]);

  const activeToken =
    queueTokens.find(
      (t) =>
        String(t.counter) === String(selectedCounter?.id) &&
        (t.status === 'called' || t.status === 'serving')
    ) || null;

  const nextWaitingToken =
    queueTokens
      .filter((t) => t.status === 'waiting')
      .sort((a, b) => a.number - b.number)[0] || null;

  const runCounterAction = async (kind, fn) => {
    if (!selectedCounter || actionLockRef.current) return;
    actionLockRef.current = true;
    setActionLoading(kind);
    try {
      await fn();
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Counter action failed.'));
      await loadCountersForOrg(selectedOrgId);
      if (selectedService) {
        await refreshQueueSnapshot(selectedOrgId, selectedService);
      }
    } finally {
      actionLockRef.current = false;
      setActionLoading('');
    }
  };

  const handleCallNext = () =>
    runCounterAction('call', async () => {
      const called = await callNext(selectedCounter.id, selectedOrgId);
      await loadCountersForOrg(selectedOrgId);
      await refreshQueueSnapshot(selectedOrgId, selectedService);
      showToast(
        'success',
        `Called token ${formatTokenNumber(called)} to ${formatCounterLabel(selectedCounter)}.`
      );
    });

  const handleRecall = () =>
    runCounterAction('recall', async () => {
      const label = activeToken ? formatTokenNumber(activeToken) : '';
      await recallToken(selectedCounter.id, selectedOrgId);
      showToast('info', `Recalled token ${label} at ${formatCounterLabel(selectedCounter)}.`);
    });

  const handleSkip = () =>
    runCounterAction('skip', async () => {
      const label = activeToken ? formatTokenNumber(activeToken) : '';
      await skipToken(selectedCounter.id, selectedOrgId);
      await loadCountersForOrg(selectedOrgId);
      await refreshQueueSnapshot(selectedOrgId, selectedService);
      showToast('info', `Skipped token ${label} at ${formatCounterLabel(selectedCounter)}.`);
    });

  const handleComplete = () =>
    runCounterAction('complete', async () => {
      const label = activeToken ? formatTokenNumber(activeToken) : '';
      await completeToken(selectedCounter.id, selectedOrgId);
      await loadCountersForOrg(selectedOrgId);
      await refreshQueueSnapshot(selectedOrgId, selectedService);
      showToast('success', `Completed token ${label} at ${formatCounterLabel(selectedCounter)}.`);
    });

  const handleCounterSelect = (value) => {
    setSelectedCounterId(value);
    try {
      sessionStorage.setItem(COUNTER_STORAGE_KEY, value);
    } catch {
      // Ignore storage errors
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/staff', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      <Navbar
        user={user}
        onLogout={handleLogout}
        subtitle="QueueSmart Counter"
        desktop
        navLinks={getStaffNavLinks(user?.role)}
      />

      {toast && (
        <div className="fixed bottom-6 right-6 z-50 w-96 max-w-[calc(100vw-2rem)] shadow-lg">
          <AlertBanner
            variant={toast.variant}
            title={toast.variant === 'error' ? 'Action blocked' : 'Counter update'}
            message={toast.message}
          />
        </div>
      )}

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-md sm:px-xl py-xl flex flex-col gap-lg">
        <section
          aria-label="Select Counter"
          className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-wrap items-end justify-between gap-md"
        >
          <div className="flex flex-wrap items-end gap-md">
            <label className="flex flex-col gap-xs min-w-[240px]" htmlFor="staff-branch-select">
              <span className="font-label text-label-md text-on-surface">Branch</span>
              <select
                id="staff-branch-select"
                name="org_id"
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                disabled={loadingInit || orgs.length <= 1}
                className="h-[44px] px-md rounded-md bg-surface border border-border text-body-md font-medium text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none disabled:bg-background"
              >
                {orgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-xs min-w-[260px]" htmlFor="staff-counter-select">
              <span className="font-label text-label-md text-on-surface">Select Counter</span>
              <select
                id="staff-counter-select"
                name="counter_id"
                value={selectedCounterId}
                onChange={(e) => handleCounterSelect(e.target.value)}
                disabled={loadingInit || counters.length === 0}
                className="h-[44px] px-md rounded-md bg-surface border border-border text-body-md font-medium text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              >
                {counters.map((counter) => (
                  <option key={counter.id} value={String(counter.id)}>
                    {formatCounterLabel(counter)} — {getServiceLabel(counter.service, serviceCatalog)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-sm">
            {selectedCounter && (
              <span className="inline-flex items-center px-md py-xs rounded-full bg-primary-soft text-primary font-label text-label-md">
                {formatCounterLabel(selectedCounter)} · {getServiceLabel(selectedCounter.service, serviceCatalog)}
              </span>
            )}
            <SyncStatusText lastSyncedAt={lastSyncedAt} syncing={syncing} location={syncLocation} />
            <ConnectionBadge orgId={selectedOrgId} />
            <button
              type="button"
              onClick={() => syncNow({ refreshData: true })}
              disabled={syncing || !selectedOrgId}
              className="inline-flex items-center gap-xs h-[40px] px-sm rounded-md bg-surface border border-border text-on-surface font-label text-label-md hover:bg-background disabled:opacity-60"
            >
              <RefreshCw
                className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        </section>

        {loadingInit ? (
          <CounterWorkspaceSkeleton />
        ) : counters.length === 0 ? (
          <div className="bg-surface border border-border rounded-lg p-xl text-center">
            <h1 className="font-headline text-headline-md text-on-surface">
              No counters configured
            </h1>
            <p className="font-body text-body-md text-muted mt-xs">
              Ask your branch manager to add an active counter to begin serving tokens.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-start">
            <section aria-label="Active counter controls" className="lg:col-span-5">
              <CounterPanel
                counter={selectedCounter}
                activeToken={activeToken}
                nextWaitingToken={nextWaitingToken}
                actionLoading={actionLoading}
                onCallNext={handleCallNext}
                onRecall={handleRecall}
                onSkip={handleSkip}
                onComplete={handleComplete}
              />
            </section>

            <section aria-label="Waiting queue list" className="lg:col-span-4">
              <QueueList
                tokens={queueTokens}
                service={selectedService}
                loading={loadingQueue}
              />
            </section>

            <div className="lg:col-span-3">
              <CounterQrCard counterId={selectedCounterId} />
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
