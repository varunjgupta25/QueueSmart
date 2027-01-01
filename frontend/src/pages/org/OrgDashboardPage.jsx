import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  addOrgStaff,
  createCounter,
  createService,
  deleteService,
  dropCounter,
  getManagerCounters,
  getManagerOverview,
  getOrgStaff,
  getOrgs,
  getServiceCatalog,
  removeOrgStaff,
  subscribeEvents,
  subscribeQueue,
  updateManagerCounter,
} from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { ConnectionBadge } from '../../components/ConnectionBadge';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { DashboardSkeleton } from '../../components/Skeletons';
import { StatusBadge } from '../../components/StatusBadge';
import { SyncStatusText } from '../../components/SyncStatusText';
import { useAutoSyncWithLocation } from '../../hooks/useAutoSyncWithLocation';
import {
  formatEstimatedWait,
  getServiceLabel,
  maskEmail,
} from '../../utils/formatters';
import { getStaffNavLinks } from './OrgCounterPage';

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
  const [selectedOrgId, setSelectedOrgId] = useState(() => user?.org_id || '');
  const [stats, setStats] = useState(null);
  const [managerCounters, setManagerCounters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);

  const [serviceCatalog, setServiceCatalog] = useState([]);
  const [newServiceName, setNewServiceName] = useState('');
  const [newServicePrefix, setNewServicePrefix] = useState('');
  const [addingService, setAddingService] = useState(false);
  const [serviceError, setServiceError] = useState('');
  const [confirmDeleteServiceId, setConfirmDeleteServiceId] = useState('');
  const [deletingServiceId, setDeletingServiceId] = useState('');

  const [newService, setNewService] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newCounterId, setNewCounterId] = useState('');
  const [creating, setCreating] = useState(false);
  const [confirmDropId, setConfirmDropId] = useState('');
  const [droppingId, setDroppingId] = useState('');
  const [togglingCounterId, setTogglingCounterId] = useState('');
  const [editingCounterId, setEditingCounterId] = useState('');
  const [editCounterName, setEditCounterName] = useState('');
  const [editCounterService, setEditCounterService] = useState('');
  const [savingCounterEdit, setSavingCounterEdit] = useState(false);

  const [staffList, setStaffList] = useState([]);
  const [staffEmail, setStaffEmail] = useState('');
  const [addingStaff, setAddingStaff] = useState(false);
  const [confirmRemoveEmail, setConfirmRemoveEmail] = useState('');
  const [removingEmail, setRemovingEmail] = useState('');

  const debounceRef = useRef(null);

  const loadStats = useCallback(async (orgId, { silent = false } = {}) => {
    if (!orgId) return;
    if (!silent) setLoading(true);
    setRefreshing(true);
    setErrorMessage('');
    try {
      const [data, countersData, staff, catalog] = await Promise.all([
        getManagerOverview(orgId),
        getManagerCounters(orgId).catch(() => []),
        getOrgStaff(orgId).catch(() => []),
        getServiceCatalog(orgId).catch(() => []),
      ]);
      const safeCatalog = Array.isArray(catalog) ? catalog : [];
      const safeCounters = Array.isArray(countersData) ? countersData : [];
      setStats(data);
      setManagerCounters(safeCounters);
      setStaffList(Array.isArray(staff) ? staff : []);
      setServiceCatalog(safeCatalog);
      setLastUpdated(new Date());
      const availableIds = Array.from(
        new Set([
          ...safeCatalog.map((item) => item.id),
          ...(data?.per_service || []).map((item) => item.service),
        ])
      ).filter(Boolean);
      setNewService((prev) =>
        prev && availableIds.includes(prev) ? prev : availableIds[0] || ''
      );
      setConfirmDeleteServiceId((prev) =>
        prev && safeCatalog.some((s) => s.id === prev) ? prev : ''
      );
      setConfirmDropId((prev) =>
        prev && safeCounters.some((row) => row.id === prev) ? prev : ''
      );
      setConfirmRemoveEmail((prev) =>
        prev && (Array.isArray(staff) ? staff : []).some((s) => s.email === prev) ? prev : ''
      );
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to load manager dashboard.'));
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
        if (user?.org_id) {
          setSelectedOrgId(user.org_id);
        } else if (list.length > 0) {
          setSelectedOrgId(list[0].id);
        } else {
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setErrorMessage(getErrorMessage(err, 'Unable to load branch details.'));
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [user?.org_id]);

  const serviceKey = Array.from(
    new Set((stats?.per_counter || []).map((row) => row.service).filter(Boolean))
  ).join(',');

  const handleAutoRefresh = useCallback(() => {
    if (!selectedOrgId) return Promise.resolve();
    return loadStats(selectedOrgId, { silent: true });
  }, [selectedOrgId, loadStats]);

  const {
    syncNow,
    syncing,
    lastSyncedAt,
    setLastSyncedAt,
    location: syncLocation,
  } = useAutoSyncWithLocation({
    enabled: Boolean(selectedOrgId),
    onRefresh: handleAutoRefresh,
  });

  useEffect(() => {
    if (!selectedOrgId) return undefined;
    loadStats(selectedOrgId).then(() => {
      setLastSyncedAt(new Date());
    });
    return undefined;
  }, [selectedOrgId, loadStats, setLastSyncedAt]);

  useEffect(() => {
    if (!selectedOrgId) return undefined;

    const scheduleDebouncedRefresh = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        loadStats(selectedOrgId, { silent: true });
      }, 500);
    };

    const unsubEvents = subscribeEvents(selectedOrgId, (evt) => {
      if (
        evt.event === 'resync' ||
        evt.event === 'called' ||
        evt.event === 'skipped' ||
        evt.event === 'queue_update'
      ) {
        scheduleDebouncedRefresh();
      }
    });

    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      unsubEvents();
    };
  }, [selectedOrgId, loadStats]);

  useEffect(() => {
    if (!selectedOrgId || !serviceKey) return undefined;

    const scheduleDebouncedRefresh = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        loadStats(selectedOrgId, { silent: true });
      }, 500);
    };

    const serviceNames = serviceKey.split(',');
    const unsubs = serviceNames.map((svc) =>
      subscribeQueue(selectedOrgId, svc, () => {
        scheduleDebouncedRefresh();
      })
    );

    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, [selectedOrgId, serviceKey, loadStats]);

  const handleLogout = () => {
    logout();
    navigate('/staff', { replace: true });
  };

  const handleCreateService = async (e) => {
    e.preventDefault();
    if (!selectedOrgId || addingService) return;
    const trimmedName = newServiceName.trim();
    if (!trimmedName || !/[a-zA-Z0-9]/.test(trimmedName)) {
      setServiceError('Please enter a service name with letters or numbers.');
      return;
    }

    setAddingService(true);
    setServiceError('');
    setErrorMessage('');
    setActionNotice('');
    try {
      const created = await createService(selectedOrgId, {
        name: trimmedName,
        prefix: newServicePrefix.trim() || undefined,
      });
      setNewServiceName('');
      setNewServicePrefix('');
      setNewService(created.id);
      setActionNotice(`Added service "${created.name}".`);
      await loadStats(selectedOrgId, { silent: true });
    } catch (err) {
      setServiceError(getErrorMessage(err, 'Unable to add service.'));
    } finally {
      setAddingService(false);
    }
  };

  const handleConfirmDeleteService = async (svc) => {
    if (!selectedOrgId || deletingServiceId) return;
    setDeletingServiceId(svc.id);
    setServiceError('');
    setErrorMessage('');
    setActionNotice('');
    try {
      await deleteService(selectedOrgId, svc.id);
      setConfirmDeleteServiceId('');
      setActionNotice(`Removed service "${svc.name}".`);
      await loadStats(selectedOrgId, { silent: true });
    } catch (err) {
      setServiceError(getErrorMessage(err, 'Unable to remove service.'));
    } finally {
      setDeletingServiceId('');
    }
  };

  const handleCreateCounter = async (e) => {
    e.preventDefault();
    if (!selectedOrgId || !newService || creating) return;
    const counterName = newLabel.trim() || getServiceLabel(newService, serviceCatalog);
    setCreating(true);
    setErrorMessage('');
    setActionNotice('');
    try {
      const created = await createCounter(selectedOrgId, {
        name: counterName,
        service: newService,
        counter_id: newCounterId.trim() || undefined,
      });
      setNewLabel('');
      setNewCounterId('');
      setActionNotice(
        `Created ${created.name || created.id} for ${getServiceLabel(created.service, serviceCatalog)}.`
      );
      await loadStats(selectedOrgId, { silent: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to create counter.'));
    } finally {
      setCreating(false);
    }
  };

  const handleToggleCounterPause = async (counter) => {
    if (!selectedOrgId || togglingCounterId) return;
    const nextStatus = counter.status === 'paused' ? 'active' : 'paused';
    setTogglingCounterId(counter.id);
    setErrorMessage('');
    setActionNotice('');
    try {
      await updateManagerCounter(counter.id, { status: nextStatus }, selectedOrgId);
      setActionNotice(
        `Counter ${counter.name || counter.id} is now ${nextStatus}.`
      );
      await loadStats(selectedOrgId, { silent: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to update counter status.'));
    } finally {
      setTogglingCounterId('');
    }
  };

  const startEditCounter = (counter) => {
    setEditingCounterId(counter.id);
    setEditCounterName(counter.name || counter.id);
    setEditCounterService(counter.service);
  };

  const handleSaveCounterEdit = async (counterId) => {
    if (!selectedOrgId || savingCounterEdit) return;
    const trimmed = editCounterName.trim();
    if (!trimmed) {
      setErrorMessage('Counter name cannot be blank.');
      return;
    }
    setSavingCounterEdit(true);
    setErrorMessage('');
    setActionNotice('');
    try {
      await updateManagerCounter(
        counterId,
        { name: trimmed, service: editCounterService },
        selectedOrgId
      );
      setEditingCounterId('');
      setActionNotice(`Updated counter ${trimmed}.`);
      await loadStats(selectedOrgId, { silent: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to update counter.'));
    } finally {
      setSavingCounterEdit(false);
    }
  };

  const handleConfirmDrop = async (counterId) => {
    if (!selectedOrgId || droppingId) return;
    setDroppingId(counterId);
    setErrorMessage('');
    setActionNotice('');
    try {
      await dropCounter(selectedOrgId, counterId);
      setConfirmDropId('');
      setActionNotice(`Deleted counter ${counterId}.`);
      await loadStats(selectedOrgId, { silent: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to delete counter.'));
    } finally {
      setDroppingId('');
    }
  };

  const handleAddStaff = async (e) => {
    e.preventDefault();
    const cleaned = staffEmail.trim().toLowerCase();
    if (!selectedOrgId || addingStaff) return;
    if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      setErrorMessage('Please enter a valid staff email address.');
      return;
    }
    setAddingStaff(true);
    setErrorMessage('');
    setActionNotice('');
    try {
      const added = await addOrgStaff(selectedOrgId, { email: cleaned });
      setStaffEmail('');
      setActionNotice(`Added ${added.email} as branch staff.`);
      await loadStats(selectedOrgId, { silent: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to add staff member.'));
    } finally {
      setAddingStaff(false);
    }
  };

  const handleConfirmRemoveStaff = async (email) => {
    if (!selectedOrgId || removingEmail) return;
    setRemovingEmail(email);
    setErrorMessage('');
    setActionNotice('');
    try {
      await removeOrgStaff(selectedOrgId, email);
      setConfirmRemoveEmail('');
      setActionNotice(`Revoked staff access for ${email}.`);
      await loadStats(selectedOrgId, { silent: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to remove staff member.'));
    } finally {
      setRemovingEmail('');
    }
  };

  const perCounterStats = stats?.per_counter || [];
  const statsByCounterId = new Map(perCounterStats.map((row) => [row.counter_id, row]));
  const combinedCounters =
    managerCounters.length > 0
      ? managerCounters.map((mc) => {
          const statRow = statsByCounterId.get(mc.id) || {};
          return {
            ...mc,
            waiting: statRow.waiting ?? 0,
            served_today: statRow.served_today ?? 0,
            avg_service_seconds: statRow.avg_service_seconds ?? 180,
          };
        })
      : perCounterStats.map((row) => ({
          id: row.counter_id,
          name: row.name || row.label || row.counter_id,
          service: row.service,
          status: row.admin_status || (row.status === 'paused' ? 'paused' : 'active'),
          busy: row.status === 'busy',
          waiting: row.waiting ?? 0,
          served_today: row.served_today ?? 0,
          avg_service_seconds: row.avg_service_seconds ?? 180,
        }));

  const apiPerService = stats?.per_service || [];
  const waitingByService = apiPerService.map((item) => ({
    service: item.service,
    waiting: item.waiting || 0,
    active_counters: item.active_counters || 0,
    avg_service_seconds: item.avg_service_seconds || 0,
    estimated_wait_seconds: item.estimated_wait_seconds || 0,
    estimated_wait_minutes: item.estimated_wait_minutes || 0,
  }));
  const totalWaiting = stats?.currently_waiting ?? waitingByService.reduce((sum, item) => sum + item.waiting, 0);
  const maxWaiting = Math.max(1, ...waitingByService.map((item) => item.waiting));
  const activeCountersCount =
    stats?.active_counters ?? combinedCounters.filter((c) => c.status === 'active').length;

  const serviceOptions = Array.from(
    new Set([
      ...serviceCatalog.map((item) => item.id),
      ...waitingByService.map((item) => item.service),
      ...combinedCounters.map((item) => item.service),
    ])
  ).filter(Boolean);

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      <Navbar
        user={user}
        onLogout={handleLogout}
        subtitle="QueueSmart Manager"
        desktop
        navLinks={getStaffNavLinks(user?.role)}
      />

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-xl py-xl flex flex-col gap-lg">
        <header className="flex flex-wrap items-center justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg text-on-surface">Branch Overview</h1>
            <div className="flex flex-wrap items-center gap-x-sm gap-y-1 font-body text-body-md text-muted">
              <span>Signed in as {maskEmail(user?.email)}</span>
              <span aria-hidden="true">·</span>
              <SyncStatusText
                lastSyncedAt={lastSyncedAt || lastUpdated}
                syncing={syncing || refreshing}
                location={syncLocation}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-sm">
            {orgs.length > 0 && (
              <span className="inline-flex items-center h-[40px] px-md rounded-md bg-surface border border-border text-body-md font-medium text-on-surface">
                {orgs.find((o) => o.id === selectedOrgId)?.name || selectedOrgId}
              </span>
            )}

            <ConnectionBadge orgId={selectedOrgId} />

            <button
              type="button"
              onClick={() => syncNow({ refreshData: true })}
              disabled={syncing || refreshing || !selectedOrgId}
              className="inline-flex items-center gap-xs h-[44px] px-md rounded-md bg-surface border border-border text-on-surface font-label text-label-md hover:bg-background disabled:opacity-60"
            >
              <RefreshCw
                className={`w-4 h-4 ${syncing || refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        </header>

        <AlertBanner variant="error" title="Manager error" message={errorMessage} />
        <AlertBanner variant="success" title="Updated" message={actionNotice} />

        {loading ? (
          <DashboardSkeleton />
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

            {/* Waiting Per Service */}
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
                            {getServiceLabel(item.service, serviceCatalog)}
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

            {/* Services Management */}
            <section
              aria-label="Services management"
              className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
            >
              <div className="flex flex-wrap items-center justify-between gap-md">
                <div>
                  <h2 className="font-title text-title-md text-on-surface">Services</h2>
                  <p className="font-body text-body-md text-muted">
                    Configure queue services for your branch before assigning counters.
                  </p>
                </div>
                <span className="font-body text-body-md text-muted tabular-nums">
                  {serviceCatalog.length} active
                </span>
              </div>

              <AlertBanner variant="error" title="Service notice" message={serviceError} />

              <form
                onSubmit={handleCreateService}
                className="p-md rounded-md bg-background border border-border flex flex-wrap items-end gap-sm"
                noValidate
              >
                <label className="flex flex-col gap-1 flex-1 min-w-[220px]" htmlFor="new-service-name">
                  <span className="font-label text-body-md text-muted">Service name</span>
                  <input
                    id="new-service-name"
                    name="service_name"
                    type="text"
                    placeholder="e.g. General Consultation, Document Pickup, Express Desk"
                    value={newServiceName}
                    onChange={(e) => {
                      setNewServiceName(e.target.value);
                      if (serviceError) setServiceError('');
                    }}
                    disabled={addingService}
                    className="h-[40px] px-sm rounded-md bg-surface border border-border text-body-md text-on-surface placeholder:text-muted focus:border-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 w-[130px]" htmlFor="new-service-prefix">
                  <span className="font-label text-body-md text-muted">Token prefix</span>
                  <input
                    id="new-service-prefix"
                    name="service_prefix"
                    type="text"
                    maxLength={12}
                    placeholder="e.g. A, DOC"
                    value={newServicePrefix}
                    onChange={(e) => {
                      setNewServicePrefix(e.target.value);
                      if (serviceError) setServiceError('');
                    }}
                    disabled={addingService}
                    className="h-[40px] px-sm rounded-md bg-surface border border-border text-body-md text-on-surface placeholder:text-muted focus:border-primary focus:outline-none"
                  />
                </label>

                <button
                  type="submit"
                  disabled={addingService || !selectedOrgId}
                  className="inline-flex items-center gap-xs h-[40px] px-md rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95 disabled:opacity-60"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>{addingService ? 'Adding...' : 'Add service'}</span>
                </button>
              </form>

              {serviceCatalog.length === 0 ? (
                <p className="font-body text-body-md text-muted">
                  No services configured yet. Add one above to get started.
                </p>
              ) : (
                <div className="flex flex-wrap gap-sm">
                  {serviceCatalog.map((svc) => {
                    const inUse = (svc.active_counters || 0) > 0 || (svc.waiting || 0) > 0;
                    const isConfirming = confirmDeleteServiceId === svc.id;
                    return (
                      <div
                        key={svc.id}
                        className="inline-flex flex-wrap items-center gap-sm px-md py-sm rounded-md bg-background border border-border"
                      >
                        <div className="flex items-center gap-xs">
                          <span className="font-label text-label-md text-on-surface">
                            {svc.name}
                          </span>
                          {svc.prefix && (
                            <span className="px-1.5 py-0.5 rounded bg-primary-soft text-primary font-label text-xs">
                              {svc.prefix}
                            </span>
                          )}
                          <span className="font-body text-xs text-muted tabular-nums">
                            {svc.active_counters || 0} counter
                            {(svc.active_counters || 0) === 1 ? '' : 's'}
                          </span>
                        </div>

                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleConfirmDeleteService(svc)}
                              disabled={deletingServiceId === svc.id}
                              className="px-2 py-0.5 rounded-sm bg-danger text-on-primary font-label text-xs disabled:opacity-60"
                            >
                              {deletingServiceId === svc.id ? 'Removing...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteServiceId('')}
                              className="px-2 py-0.5 rounded-sm border border-border bg-surface text-on-surface font-label text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={inUse}
                            title={
                              inUse
                                ? 'Delete active counters and finish waiting tokens before removing'
                                : `Remove ${svc.name}`
                            }
                            aria-label={`Remove ${svc.name}`}
                            onClick={() => setConfirmDeleteServiceId(svc.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm border border-danger/40 text-danger font-label text-xs hover:bg-surface disabled:opacity-40 disabled:border-border disabled:text-muted disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            <span>{inUse ? 'In use' : 'Remove'}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Counters CRUD Table */}
            <section
              aria-label="Counters management"
              className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
            >
              <div className="flex flex-wrap items-center justify-between gap-md">
                <h2 className="font-title text-title-md text-on-surface">Counters CRUD</h2>
                <span className="font-body text-body-md text-muted tabular-nums">
                  {combinedCounters.length} / 30
                </span>
              </div>

              <form
                onSubmit={handleCreateCounter}
                className="p-md rounded-md bg-background border border-border flex flex-wrap items-end gap-sm"
              >
                <label className="flex flex-col gap-1 min-w-[160px]" htmlFor="new-counter-service">
                  <span className="font-label text-body-md text-muted">Service</span>
                  <select
                    id="new-counter-service"
                    name="service"
                    value={newService}
                    onChange={(e) => setNewService(e.target.value)}
                    disabled={creating || serviceOptions.length === 0}
                    className="h-[40px] px-sm rounded-md bg-surface border border-border text-body-md text-on-surface focus:border-primary focus:outline-none"
                  >
                    {serviceOptions.map((svcKey) => (
                      <option key={svcKey} value={svcKey}>
                        {getServiceLabel(svcKey, serviceCatalog)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 flex-1 min-w-[180px]" htmlFor="new-counter-label">
                  <span className="font-label text-body-md text-muted">Counter name</span>
                  <input
                    id="new-counter-label"
                    name="name"
                    type="text"
                    placeholder="e.g. Desk 1 or Express Window"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    disabled={creating}
                    className="h-[40px] px-sm rounded-md bg-surface border border-border text-body-md text-on-surface placeholder:text-muted focus:border-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 min-w-[180px]" htmlFor="new-counter-id">
                  <span className="font-label text-body-md text-muted">Counter ID (optional)</span>
                  <input
                    id="new-counter-id"
                    name="counter_id"
                    type="text"
                    placeholder="Auto-generated if blank"
                    value={newCounterId}
                    onChange={(e) => setNewCounterId(e.target.value)}
                    disabled={creating}
                    className="h-[40px] px-sm rounded-md bg-surface border border-border text-body-md text-on-surface placeholder:text-muted focus:border-primary focus:outline-none"
                  />
                </label>

                <button
                  type="submit"
                  disabled={creating || !selectedOrgId || !newService}
                  className="inline-flex items-center gap-xs h-[40px] px-md rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95 disabled:opacity-60"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>{creating ? 'Creating...' : 'Create counter'}</span>
                </button>
              </form>

              {combinedCounters.length === 0 ? (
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
                        <th className="py-sm pl-md font-label text-label-md text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {combinedCounters.map((row) => {
                        const isPaused = row.status === 'paused';
                        const isEditing = editingCounterId === row.id;
                        const isConfirming = confirmDropId === row.id;

                        return (
                          <tr key={row.id}>
                            <td className="py-md pr-md font-label text-label-md text-on-surface">
                              {isEditing ? (
                                <input
                                  type="text"
                                  value={editCounterName}
                                  onChange={(e) => setEditCounterName(e.target.value)}
                                  className="h-[34px] px-sm rounded-sm border border-border bg-surface text-body-md"
                                />
                              ) : (
                                <span>
                                  {row.name || row.id}{' '}
                                  <span className="font-body text-xs text-muted">({row.id})</span>
                                </span>
                              )}
                            </td>
                            <td className="py-md px-md font-body text-body-md text-on-surface">
                              {isEditing ? (
                                <select
                                  value={editCounterService}
                                  onChange={(e) => setEditCounterService(e.target.value)}
                                  className="h-[34px] px-sm rounded-sm border border-border bg-surface text-body-md"
                                >
                                  {serviceOptions.map((svcKey) => (
                                    <option key={svcKey} value={svcKey}>
                                      {getServiceLabel(svcKey, serviceCatalog)}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                getServiceLabel(row.service, serviceCatalog)
                              )}
                            </td>
                            <td className="py-md px-md">
                              <div className="flex flex-wrap items-center gap-xs">
                                <StatusBadge
                                  status={row.busy ? 'busy' : isPaused ? 'paused' : 'active'}
                                  label={row.busy ? 'Serving' : isPaused ? 'Paused' : 'Active'}
                                />
                              </div>
                            </td>
                            <td className="py-md px-md font-body text-body-md text-on-surface tabular-nums">
                              {row.waiting}
                            </td>
                            <td className="py-md px-md font-body text-body-md text-on-surface tabular-nums">
                              {row.served_today}
                            </td>
                            <td className="py-md pl-md text-right">
                              {isEditing ? (
                                <div className="inline-flex items-center gap-xs">
                                  <button
                                    type="button"
                                    onClick={() => handleSaveCounterEdit(row.id)}
                                    disabled={savingCounterEdit}
                                    className="inline-flex items-center gap-1 px-sm py-1 rounded-sm bg-primary text-on-primary font-label text-xs"
                                  >
                                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Save</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingCounterId('')}
                                    className="inline-flex items-center gap-1 px-sm py-1 rounded-sm border border-border bg-background text-on-surface font-label text-xs"
                                  >
                                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Cancel</span>
                                  </button>
                                </div>
                              ) : isConfirming ? (
                                <div className="inline-flex flex-wrap items-center justify-end gap-xs">
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmDrop(row.id)}
                                    disabled={droppingId === row.id}
                                    className="px-sm py-1 rounded-sm bg-danger text-on-primary font-label text-xs disabled:opacity-60"
                                  >
                                    {droppingId === row.id ? 'Deleting...' : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDropId('')}
                                    className="px-sm py-1 rounded-sm border border-border bg-background text-on-surface font-label text-xs"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex flex-wrap items-center justify-end gap-xs">
                                  <button
                                    type="button"
                                    onClick={() => startEditCounter(row)}
                                    className="inline-flex items-center gap-1 px-sm py-1 rounded-sm border border-border bg-surface text-on-surface font-label text-xs hover:bg-background"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleCounterPause(row)}
                                    disabled={togglingCounterId === row.id}
                                    className="inline-flex items-center gap-1 px-sm py-1 rounded-sm border border-border bg-surface text-on-surface font-label text-xs hover:bg-background disabled:opacity-50"
                                  >
                                    {isPaused ? (
                                      <>
                                        <Play className="w-3.5 h-3.5 text-success" aria-hidden="true" />
                                        <span>Resume</span>
                                      </>
                                    ) : (
                                      <>
                                        <Pause className="w-3.5 h-3.5 text-warning" aria-hidden="true" />
                                        <span>Pause</span>
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={row.busy}
                                    title={
                                      row.busy
                                        ? 'Finish or skip the active token before deleting'
                                        : 'Delete counter'
                                    }
                                    onClick={() => setConfirmDropId(row.id)}
                                    className="inline-flex items-center gap-1 px-sm py-1 rounded-sm border border-danger/40 text-danger font-label text-xs hover:bg-background disabled:opacity-40 disabled:border-border disabled:text-muted disabled:cursor-not-allowed"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>{row.busy ? 'Serving' : 'Delete'}</span>
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Staff Emails Management (staff role only) */}
            <section
              aria-label="Staff members"
              className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
            >
              <div className="flex flex-wrap items-center justify-between gap-md">
                <div>
                  <h2 className="font-title text-title-md text-on-surface">Staff Emails</h2>
                  <p className="font-body text-xs text-muted">
                    Add counter operator emails for this branch (managers cannot promote or remove managers).
                  </p>
                </div>
                <span className="font-body text-body-md text-muted tabular-nums">
                  {staffList.length} / 50 active
                </span>
              </div>

              <form
                onSubmit={handleAddStaff}
                className="p-md rounded-md bg-background border border-border flex flex-wrap items-end gap-sm"
                noValidate
              >
                <label className="flex flex-col gap-1 flex-1 min-w-[220px]" htmlFor="new-staff-email">
                  <span className="font-label text-body-md text-muted">Staff email</span>
                  <input
                    id="new-staff-email"
                    name="staff_email"
                    type="email"
                    placeholder="e.g. operator@organization.com"
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    disabled={addingStaff}
                    className="h-[40px] px-sm rounded-md bg-surface border border-border text-body-md text-on-surface placeholder:text-muted focus:border-primary focus:outline-none"
                  />
                </label>

                <button
                  type="submit"
                  disabled={addingStaff || !selectedOrgId}
                  className="inline-flex items-center gap-xs h-[40px] px-md rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95 disabled:opacity-60"
                >
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                  <span>{addingStaff ? 'Adding...' : 'Add staff'}</span>
                </button>
              </form>

              {staffList.length === 0 ? (
                <p className="font-body text-body-md text-muted">No staff members configured.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border text-muted">
                        <th className="py-sm pr-md font-label text-label-md">Email</th>
                        <th className="py-sm px-md font-label text-label-md">Role</th>
                        <th className="py-sm px-md font-label text-label-md">Added</th>
                        <th className="py-sm pl-md font-label text-label-md text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {staffList.map((member) => {
                        const isManagerRow = member.role === 'manager';
                        const isConfirming = confirmRemoveEmail === member.email;

                        return (
                          <tr key={member.email}>
                            <td className="py-md pr-md font-label text-label-md text-on-surface break-all">
                              {member.email}
                            </td>
                            <td className="py-md px-md">
                              <StatusBadge
                                status={member.role}
                                tone={isManagerRow ? 'primary' : undefined}
                                label={isManagerRow ? 'Manager' : 'Staff'}
                              />
                            </td>
                            <td className="py-md px-md font-body text-body-md text-muted tabular-nums">
                              {member.created_at || member.added_at
                                ? new Date(member.created_at || member.added_at).toLocaleDateString()
                                : '—'}
                            </td>
                            <td className="py-md pl-md text-right">
                              {isConfirming ? (
                                <div className="inline-flex flex-wrap items-center justify-end gap-xs">
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmRemoveStaff(member.email)}
                                    disabled={removingEmail === member.email}
                                    className="px-sm py-1 rounded-sm bg-danger text-on-primary font-label text-xs disabled:opacity-60"
                                  >
                                    {removingEmail === member.email ? 'Removing...' : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveEmail('')}
                                    className="px-sm py-1 rounded-sm border border-border bg-background text-on-surface font-label text-xs"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isManagerRow}
                                  title={
                                    isManagerRow
                                      ? 'Only Super Admin manages branch managers'
                                      : `Remove ${member.email}`
                                  }
                                  onClick={() => setConfirmRemoveEmail(member.email)}
                                  className="inline-flex items-center gap-1 px-sm py-1 rounded-sm border border-danger/40 text-danger font-label text-xs hover:bg-background disabled:opacity-40 disabled:border-border disabled:text-muted disabled:cursor-not-allowed"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{isManagerRow ? 'Protected' : 'Remove'}</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
