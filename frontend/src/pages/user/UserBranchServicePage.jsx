import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RefreshCw, Ticket } from 'lucide-react';
import {
  getMyToken,
  getOrgs,
  getServiceCatalog,
  getServices,
  subscribeEvents,
  subscribeQueue,
} from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { ConnectionBadge } from '../../components/ConnectionBadge';
import { Navbar } from '../../components/Navbar';
import { ServiceCard } from '../../components/ServiceCard';
import { BranchSelectorSkeleton, ServiceListSkeleton } from '../../components/Skeletons';
import { StatusBadge } from '../../components/StatusBadge';
import { unlockAlertAudio } from '../../utils/alerts';
import { formatTokenNumber } from '../../utils/formatters';

export function UserBranchServicePage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [services, setServices] = useState([]);
  const [serviceCatalog, setServiceCatalog] = useState({});
  const [activeToken, setActiveToken] = useState(null);

  const [loadingOrgs, setLoadingOrgs] = useState(true);
  const [loadingServices, setLoadingServices] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const loadInitial = useCallback(async () => {
    setLoadingOrgs(true);
    setErrorMessage('');
    try {
      const [orgList, currentToken] = await Promise.all([getOrgs(), getMyToken()]);
      setOrgs(orgList);
      setActiveToken(currentToken);
      if (orgList.length > 0) {
        setSelectedOrgId((prev) => prev || orgList[0].id);
      }
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Could not load branches.'));
    } finally {
      setLoadingOrgs(false);
    }
  }, []);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  const serviceKey = services.map((item) => item.service).join(',');

  useEffect(() => {
    if (!selectedOrgId) return undefined;
    let active = true;
    setLoadingServices(true);

    Promise.all([
      getServices(selectedOrgId),
      getServiceCatalog(selectedOrgId).catch(() => []),
    ])
      .then(([list, catalog]) => {
        if (!active) return;
        setServices(list);
        if (Array.isArray(catalog) && catalog.length > 0) {
          const nextMap = {};
          for (const item of catalog) {
            nextMap[item.id] = item;
          }
          setServiceCatalog(nextMap);
        }
      })
      .catch((err) => {
        if (active) setErrorMessage(getErrorMessage(err, 'Could not load services.'));
      })
      .finally(() => {
        if (active) setLoadingServices(false);
      });

    return () => {
      active = false;
    };
  }, [selectedOrgId]);

  useEffect(() => {
    if (!selectedOrgId) return undefined;
    let active = true;
    let refreshTimer = null;
    const serviceNames = serviceKey.split(',').filter(Boolean);

    const scheduleServicesRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        Promise.all([
          getServices(selectedOrgId),
          getServiceCatalog(selectedOrgId).catch(() => []),
        ])
          .then(([list, catalog]) => {
            if (!active) return;
            setServices(list);
            if (Array.isArray(catalog) && catalog.length > 0) {
              const nextMap = {};
              for (const item of catalog) {
                nextMap[item.id] = item;
              }
              setServiceCatalog(nextMap);
            }
          })
          .catch(() => {
            // Keep latest known service summaries if background refresh fails
          });
      }, 250);
    };

    const serviceSubs = serviceNames.map((svc) =>
      subscribeQueue(selectedOrgId, svc, ({ tokens }) => {
        if (!active) return;
        const waitingCount = tokens.filter((t) => t.status === 'waiting').length;
        setServices((prev) =>
          prev.map((item) =>
            item.service === svc ? { ...item, waiting: waitingCount } : item
          )
        );
        scheduleServicesRefresh();
      })
    );

    const unsubEvents = subscribeEvents(selectedOrgId, (evt) => {
      if (!active) return;
      if (evt.event === 'resync') {
        if (Array.isArray(evt.services)) {
          setServices(evt.services);
        }
        if ('myToken' in evt) {
          setActiveToken(evt.myToken);
        }
      } else if (
        evt.event === 'called' ||
        evt.event === 'skipped' ||
        evt.event === 'queue_update'
      ) {
        scheduleServicesRefresh();
      }
    });

    return () => {
      active = false;
      if (refreshTimer) clearTimeout(refreshTimer);
      serviceSubs.forEach((unsub) => unsub());
      unsubEvents();
    };
  }, [selectedOrgId, serviceKey]);

  const handleSelectService = (service) => {
    unlockAlertAudio();
    if (activeToken) {
      navigate('/user/token');
      return;
    }
    navigate(
      `/user/checkin?org=${encodeURIComponent(selectedOrgId)}&service=${encodeURIComponent(
        service
      )}`
    );
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <div className="min-h-screen w-full max-w-[390px] mx-auto flex flex-col">
        <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart" />

        <main className="flex-1 px-md py-lg flex flex-col gap-lg">
          {activeToken && (
            <div className="bg-primary-soft border border-primary/20 rounded-lg p-md flex items-center justify-between gap-sm">
              <div className="flex items-center gap-sm min-w-0">
                <Ticket className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-label text-label-md text-on-surface">
                    Active token: {formatTokenNumber(activeToken)}
                  </p>
                  <p className="font-body text-body-md text-muted truncate">
                    Status: {activeToken.status}
                  </p>
                </div>
              </div>
              <Link
                to="/user/token"
                className="inline-flex items-center justify-center h-[40px] px-md rounded-md bg-primary text-on-primary font-label text-label-md shrink-0"
              >
                View
              </Link>
            </div>
          )}

          <AlertBanner
            variant="error"
            title="Queue notice"
            message={errorMessage}
            action={
              orgs.length === 0 ? (
                <button
                  type="button"
                  onClick={loadInitial}
                  className="inline-flex items-center gap-1 px-sm py-xs rounded-sm border border-border font-label text-label-md text-on-surface"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Retry</span>
                </button>
              ) : null
            }
          />

          {/* Branch Picker */}
          <section aria-label="Branch selection" className="flex flex-col gap-xs">
            <div className="flex items-center justify-between gap-sm">
              <label htmlFor="org-select" className="font-label text-label-md text-on-surface">
                Selected branch
              </label>
              <div className="flex items-center gap-xs">
                <ConnectionBadge orgId={selectedOrgId} />
                <StatusBadge status="open" />
              </div>
            </div>

            {loadingOrgs ? (
              <BranchSelectorSkeleton />
            ) : orgs.length === 0 ? (
              <div className="bg-surface border border-border rounded-lg p-md text-center">
                <p className="font-body text-body-md text-muted">No branches available right now.</p>
              </div>
            ) : (
              <select
                id="org-select"
                value={selectedOrgId}
                onChange={(e) => {
                  setSelectedOrgId(e.target.value);
                  setErrorMessage('');
                }}
                className="h-[48px] w-full pl-md pr-xl rounded-md bg-surface border border-border text-body-lg font-medium text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              >
                {orgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            )}
          </section>

          {/* Service List */}
          <section aria-label="Available services" className="flex flex-col gap-md">
            <div className="flex flex-col gap-xs">
              <h1 className="font-headline text-headline-md text-on-surface">Choose a service</h1>
              <p className="font-body text-body-md text-muted">
                Pick a service, verify your distance at the branch, and scan the entrance QR.
              </p>
            </div>

            {loadingOrgs || loadingServices ? (
              <ServiceListSkeleton count={3} />
            ) : services.length === 0 ? (
              <div className="bg-surface border border-border rounded-lg p-lg text-center">
                <p className="font-title text-title-md text-on-surface">No services available</p>
                <p className="font-body text-body-md text-muted mt-xs">
                  Select another branch to view open counters.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-sm">
                {services.map((svc) => (
                  <ServiceCard
                    key={svc.service}
                    service={svc.service}
                    label={serviceCatalog[svc.service]?.name}
                    prefix={serviceCatalog[svc.service]?.prefix}
                    waiting={svc.waiting}
                    etaMinutes={svc.eta_minutes}
                    onSelect={handleSelectService}
                  />
                ))}
              </div>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
