import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Clock, Monitor, RefreshCw, Users } from 'lucide-react';
import { getOrgStats, getOrgs, subscribeEvents, subscribeQueue } from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { ConnectionBadge } from '../../components/ConnectionBadge';
import { Navbar } from '../../components/Navbar';
import { StatusBadge } from '../../components/StatusBadge';
import { formatEstimatedWait, getServiceLabel, maskEmail } from '../../utils/formatters';
import { STAFF_NAV_LINKS } from './OrgCounterPage';

function formatSeconds(totalSeconds) {
  const secs = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function OrgDashboardPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);

  const debounceRef = useRef(null);

  const loadStats = useCallback(async (orgId, { silent = false } = {}) => {
    if (!orgId) return;
    if (!silent) setLoading(true);
    setRefreshing(true);
    setErrorMessage('');
    try {
      const data = await getOrgStats(orgId);
      setStats(data);
      setLastUpdated(new Date());
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to load dashboard stats.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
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
      .catch((err) => {
        if (active) {
          setErrorMessage(getErrorMessage(err, 'Unable to load branches.'));
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const serviceKey = Array.from(
    new Set((stats?.per_counter || []).map((row) => row.service).filter(Boolean))
  ).join(',');

  useEffect(() => {
    if (!selectedOrgId) return undefined;
    loadStats(selectedOrgId);
    return undefined;
  }, [selectedOrgId, loadStats]);

  useEffect(() => {
    if (!selectedOrgId) return undefined;

    const scheduleDebouncedRefresh = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        loadStats(selectedOrgId, { silent: true });
      }, 500);
    };

    const serviceNames = serviceKey ? serviceKey.split(',') : [];
    const unsubs = serviceNames.map((svc) =>
      subscribeQueue(selectedOrgId, svc, () => {
        scheduleDebouncedRefresh();
      })
    );

    const unsubEvents = subscribeEvents(selectedOrgId, (evt) => {
      if (evt.event === 'resync' || evt.event === 'called' || evt.event === 'skipped') {
        scheduleDebouncedRefresh();
      }
    });

    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      unsubs.forEach((unsub) => unsub());
      unsubEvents();
    };
  }, [selectedOrgId, serviceKey, loadStats]);

  const handleLogout = () => {
    logout();
    navigate('/org/login', { replace: true });
  };

  const perCounter = stats?.per_counter || [];
  const apiPerService = stats?.per_service || [];

  // Prefer backend per_service wait metrics; fall back to aggregating per_counter for mocks
  const waitingByService =
    apiPerService.length > 0
      ? apiPerService.map((item) => ({
          service: item.service,
          waiting: item.waiting || 0,
          active_counters: item.active_counters || 0,
          avg_service_seconds: item.avg_service_seconds || 0,
          estimated_wait_seconds: item.estimated_wait_seconds || 0,
          estimated_wait_minutes: item.estimated_wait_minutes || 0,
        }))
      : (() => {
          const map = new Map();
          for (const row of perCounter) {
            if (!map.has(row.service)) {
              map.set(row.service, {
                service: row.service,
                waiting: row.waiting || 0,
                active_counters: row.status !== 'closed' ? 1 : 0,
                avg_service_seconds: row.avg_service_seconds || 0,
                estimated_wait_seconds: row.estimated_wait_seconds || 0,
                estimated_wait_minutes: row.estimated_wait_minutes || 0,
              });
            } else if (row.status !== 'closed') {
              map.get(row.service).active_counters += 1;
            }
          }
          return Array.from(map.values());
        })();
  const totalWaiting = waitingByService.reduce((sum, item) => sum + item.waiting, 0);
  const maxWaiting = Math.max(1, ...waitingByService.map((item) => item.waiting));
  const activeCountersCount = perCounter.filter((c) => c.status !== 'closed').length;

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      <Navbar
        user={user}
        onLogout={handleLogout}
        subtitle="QueueSmart Staff Portal"
        desktop
        navLinks={STAFF_NAV_LINKS}
      />

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-xl py-xl flex flex-col gap-lg">
        <header className="flex flex-wrap items-center justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg text-on-surface">Branch Dashboard</h1>
            <p className="font-body text-body-md text-muted">
              Signed in as {maskEmail(user?.email)} ·{' '}
              {lastUpdated
                ? `Last updated: ${lastUpdated.toLocaleTimeString()}`
                : 'Loading metrics...'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-sm">
            {orgs.length > 0 && (
              <select
                aria-label="Branch"
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="h-[44px] px-md rounded-md bg-surface border border-border text-body-md font-medium text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              >
                {orgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            )}

            <ConnectionBadge orgId={selectedOrgId} />

            <button
              type="button"
              onClick={() => loadStats(selectedOrgId, { silent: true })}
              disabled={refreshing || !selectedOrgId}
              className="inline-flex items-center gap-xs h-[44px] px-md rounded-md bg-surface border border-border text-on-surface font-label text-label-md hover:bg-background disabled:opacity-60"
            >
              <RefreshCw
                className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        </header>

        <AlertBanner variant="error" title="Dashboard error" message={errorMessage} />

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-lg">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-28 rounded-lg bg-surface border border-border animate-pulse"
              />
            ))}
          </div>
        ) : (
          <>
            {/* Top Row: 4 Stat Cards */}
            <section
              aria-label="Key branch metrics"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-lg"
            >
              <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-sm">
                <div className="flex items-center justify-between gap-sm">
                  <span className="font-body text-body-md text-muted">Served today</span>
                  <CheckCircle2 className="w-5 h-5 text-success" aria-hidden="true" />
                </div>
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {stats?.served_today ?? 0}
                </span>
              </article>

              <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-sm">
                <div className="flex items-center justify-between gap-sm">
                  <span className="font-body text-body-md text-muted">Avg handling time</span>
                  <Clock className="w-5 h-5 text-primary" aria-hidden="true" />
                </div>
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {formatSeconds(stats?.avg_service_seconds ?? 0)}
                </span>
              </article>

              <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-sm">
                <div className="flex items-center justify-between gap-sm">
                  <span className="font-body text-body-md text-muted">Currently waiting</span>
                  <Users className="w-5 h-5 text-primary" aria-hidden="true" />
                </div>
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {totalWaiting}
                </span>
              </article>

              <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-sm">
                <div className="flex items-center justify-between gap-sm">
                  <span className="font-body text-body-md text-muted">Active counters</span>
                  <Monitor className="w-5 h-5 text-primary" aria-hidden="true" />
                </div>
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {activeCountersCount}
                </span>
              </article>
            </section>

            {/* Waiting Per Service CSS Bars */}
            <section
              aria-label="Waiting per service"
              className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
            >
              <h2 className="font-title text-title-md text-on-surface">Waiting per service</h2>
              {waitingByService.length === 0 ? (
                <p className="font-body text-body-md text-muted">No service data available.</p>
              ) : (
                <div className="flex flex-col gap-md">
                  {waitingByService.map((item) => {
                    const widthPct = Math.round((item.waiting / maxWaiting) * 100);
                    const estLabel =
                      item.waiting === 0
                        ? '0 min'
                        : formatEstimatedWait({
                            estimated_wait_seconds: item.estimated_wait_seconds,
                            estimated_wait_minutes: item.estimated_wait_minutes,
                          });
                    return (
                      <div key={item.service} className="flex flex-col gap-xs">
                        <div className="flex flex-wrap items-center justify-between gap-sm">
                          <span className="font-label text-label-md text-on-surface">
                            {getServiceLabel(item.service)}
                          </span>
                          <div className="flex flex-wrap items-center gap-md font-label text-label-md text-muted tabular-nums">
                            <span>Avg handling: {formatSeconds(item.avg_service_seconds)}</span>
                            <span>Est. wait: {estLabel}</span>
                            <span>{item.waiting} waiting</span>
                          </div>
                        </div>
                        <div className="w-full h-3 rounded-full bg-background border border-border overflow-hidden">
                          <div
                            className="h-full bg-primary rounded-full transition-all duration-300"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Per-Counter Table */}
            <section
              aria-label="Per-counter breakdown"
              className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
            >
              <h2 className="font-title text-title-md text-on-surface">Counter status</h2>
              {perCounter.length === 0 ? (
                <p className="font-body text-body-md text-muted">No counters configured.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border text-muted">
                        <th className="py-sm pr-md font-label text-label-md">Counter</th>
                        <th className="py-sm px-md font-label text-label-md">Service</th>
                        <th className="py-sm px-md font-label text-label-md">Status</th>
                        <th className="py-sm px-md font-label text-label-md">Waiting</th>
                        <th className="py-sm px-md font-label text-label-md">Served today</th>
                        <th className="py-sm pl-md font-label text-label-md text-right">
                          Avg service time
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {perCounter.map((row) => (
                        <tr key={row.counter_id}>
                          <td className="py-md pr-md font-label text-label-md text-on-surface tabular-nums">
                            Counter {row.counter_id}
                          </td>
                          <td className="py-md px-md font-body text-body-md text-on-surface">
                            {getServiceLabel(row.service)}
                          </td>
                          <td className="py-md px-md">
                            <StatusBadge status={row.status} />
                          </td>
                          <td className="py-md px-md font-body text-body-md text-on-surface tabular-nums">
                            {row.waiting}
                          </td>
                          <td className="py-md px-md font-body text-body-md text-on-surface tabular-nums">
                            {row.served_today}
                          </td>
                          <td className="py-md pl-md font-body text-body-md text-muted text-right tabular-nums">
                            {formatSeconds(row.avg_service_seconds)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
