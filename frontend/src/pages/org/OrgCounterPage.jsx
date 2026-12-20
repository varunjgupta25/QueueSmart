import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  callNext,
  completeToken,
  getCounters,
  getOrgs,
  skipToken,
  subscribeEvents,
  subscribeQueue,
} from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { ConnectionBadge } from '../../components/ConnectionBadge';
import { CounterPanel } from '../../components/CounterPanel';
import { Navbar } from '../../components/Navbar';
import { QueueList } from '../../components/QueueList';
import { getServiceLabel } from '../../utils/formatters';

export function OrgCounterPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [counters, setCounters] = useState([]);
  const [selectedCounterId, setSelectedCounterId] = useState(null);
  const [queueTokens, setQueueTokens] = useState([]);

  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [actionLoading, setActionLoading] = useState('');
  const [toast, setToast] = useState(null); // { variant, message }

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
        if (active) showToast('error', err?.error || err?.message || 'Failed to load branches.');
      })
      .finally(() => {
        if (active) setLoadingInit(false);
      });
    return () => {
      active = false;
    };
  }, [showToast]);

  useEffect(() => {
    if (!selectedOrgId) return undefined;
    let active = true;
    setLoadingQueue(true);

    getCounters(selectedOrgId)
      .then((list) => {
        if (!active) return;
        setCounters(list);
        if (list.length > 0) {
          setSelectedCounterId(list[0].id);
        } else {
          setSelectedCounterId(null);
          setQueueTokens([]);
        }
      })
      .catch((err) => {
        if (active) showToast('error', err?.error || err?.message || 'Failed to load counters.');
      })
      .finally(() => {
        if (active) setLoadingQueue(false);
      });

    return () => {
      active = false;
    };
  }, [selectedOrgId, showToast]);

  const selectedCounter =
    counters.find((c) => c.id === Number(selectedCounterId)) || null;
  const selectedService = selectedCounter?.service || '';

  useEffect(() => {
    if (!selectedOrgId || !selectedService) return undefined;
    setLoadingQueue(true);

    const unsubscribeQueue = subscribeQueue(selectedOrgId, selectedService, ({ tokens }) => {
      setQueueTokens(tokens);
      setLoadingQueue(false);
    });

    const unsubscribeEvents = subscribeEvents(selectedOrgId, (evt) => {
      if (evt.event === 'called') {
        setQueueTokens((prev) =>
          prev.map((t) =>
            t.id === evt.token_id
              ? { ...t, status: 'called', counter: evt.counter, position: 0, eta_minutes: 0 }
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
      }
    });

    return () => {
      unsubscribeQueue();
      unsubscribeEvents();
    };
  }, [selectedOrgId, selectedService]);

  const activeToken =
    queueTokens.find(
      (t) =>
        t.counter === selectedCounter?.id &&
        (t.status === 'called' || t.status === 'serving')
    ) || null;

  const nextWaitingToken =
    queueTokens
      .filter((t) => t.status === 'waiting')
      .sort((a, b) => a.number - b.number)[0] || null;

  const handleCallNext = async () => {
    if (!selectedCounter || actionLoading) return;
    setActionLoading('call');
    try {
      const called = await callNext(selectedCounter.id, selectedOrgId);
      showToast('success', `Called token ${called.id} to Counter ${selectedCounter.id}.`);
    } catch (err) {
      showToast('error', err?.error || err?.message || 'Could not call next token.');
    } finally {
      setActionLoading('');
    }
  };

  const handleSkip = async () => {
    if (!selectedCounter || actionLoading) return;
    setActionLoading('skip');
    try {
      await skipToken(selectedCounter.id, selectedOrgId);
      showToast('info', `Skipped token ${activeToken?.id || ''} at Counter ${selectedCounter.id}.`);
    } catch (err) {
      showToast('error', err?.error || err?.message || 'Could not skip token.');
    } finally {
      setActionLoading('');
    }
  };

  const handleComplete = async () => {
    if (!selectedCounter || actionLoading) return;
    setActionLoading('complete');
    try {
      await completeToken(selectedCounter.id, selectedOrgId);
      showToast(
        'success',
        `Completed token ${activeToken?.id || ''} at Counter ${selectedCounter.id}.`
      );
    } catch (err) {
      showToast('error', err?.error || err?.message || 'Could not complete token.');
    } finally {
      setActionLoading('');
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/org/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart Counter Portal" desktop />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 w-96 max-w-[calc(100vw-2rem)] shadow-lg">
          <AlertBanner
            variant={toast.variant}
            title={toast.variant === 'error' ? 'Action blocked' : 'Counter update'}
            message={toast.message}
          />
        </div>
      )}

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-xl py-xl flex flex-col gap-lg">
        {/* Branch & Counter Selector Bar */}
        <section
          aria-label="Counter configuration"
          className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-wrap items-end justify-between gap-md"
        >
          <div className="flex flex-wrap items-end gap-md">
            <label className="flex flex-col gap-xs min-w-[260px]">
              <span className="font-label text-label-md text-on-surface">Branch</span>
              <select
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                disabled={loadingInit}
                className="h-[44px] px-md rounded-md bg-surface border border-border text-body-md font-medium text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              >
                {orgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-xs min-w-[260px]">
              <span className="font-label text-label-md text-on-surface">Counter</span>
              <select
                value={selectedCounterId ?? ''}
                onChange={(e) => setSelectedCounterId(Number(e.target.value))}
                disabled={loadingInit || counters.length === 0}
                className="h-[44px] px-md rounded-md bg-surface border border-border text-body-md font-medium text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              >
                {counters.map((counter) => (
                  <option key={counter.id} value={counter.id}>
                    Counter {counter.id} — {getServiceLabel(counter.service)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center gap-sm">
            {selectedCounter && (
              <span className="inline-flex items-center px-md py-xs rounded-full bg-primary-soft text-primary font-label text-label-md">
                Counter {selectedCounter.id} · {getServiceLabel(selectedCounter.service)}
              </span>
            )}
            <ConnectionBadge orgId={selectedOrgId} />
          </div>
        </section>

        {/* Main 3-Column Counter Layout */}
        {loadingInit ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-lg">
            <div className="lg:col-span-2 h-72 rounded-lg bg-surface border border-border animate-pulse" />
            <div className="h-72 rounded-lg bg-surface border border-border animate-pulse" />
          </div>
        ) : counters.length === 0 ? (
          <div className="bg-surface border border-border rounded-lg p-xl text-center">
            <h1 className="font-headline text-headline-md text-on-surface">
              No counters configured
            </h1>
            <p className="font-body text-body-md text-muted mt-xs">
              Select a branch with active counters to manage the queue.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-lg items-start">
            <section aria-label="Active counter controls" className="lg:col-span-2">
              <CounterPanel
                counter={selectedCounter}
                activeToken={activeToken}
                nextWaitingToken={nextWaitingToken}
                actionLoading={actionLoading}
                onCallNext={handleCallNext}
                onSkip={handleSkip}
                onComplete={handleComplete}
              />
            </section>

            <aside aria-label="Waiting queue list">
              <QueueList
                tokens={queueTokens}
                service={selectedService}
                loading={loadingQueue}
              />
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
