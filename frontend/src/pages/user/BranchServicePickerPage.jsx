import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Banknote, ChevronRight, Landmark, LogOut, Ticket, User, UserPlus } from 'lucide-react';
import { BrandMark } from '../../components/BrandMark';
import { LiveBadge } from '../../components/LiveBadge';
import { useQueue } from '../../context/QueueContext';

const SERVICE_ICONS = {
  banknote: Banknote,
  'user-plus': UserPlus,
  landmark: Landmark,
};

export function BranchServicePickerPage() {
  const {
    branches,
    selectedBranchId,
    setSelectedBranchId,
    services,
    setSelectedServiceId,
    customerName,
    customerEmail,
    waitingQueue,
    customerToken,
  } = useQueue();
  const [profileOpen, setProfileOpen] = useState(false);
  const navigate = useNavigate();

  const handleSelectService = (serviceId) => {
    setSelectedServiceId(serviceId);
    navigate('/check-in');
  };

  const getBadgeStyle = (waitMins) => {
    if (waitMins < 10) {
      return 'border-success/40 text-success';
    }
    if (waitMins <= 25) {
      return 'border-warning/40 text-warning';
    }
    return 'border-danger/40 text-danger';
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <div className="min-h-screen w-full max-w-[390px] mx-auto flex flex-col">
        {/* Navbar */}
        <header className="relative bg-surface border-b border-border px-md py-sm flex items-center justify-between gap-md">
          <div className="flex items-center gap-sm">
            <div
              className="w-8 h-8 rounded-sm bg-primary flex items-center justify-center text-on-primary shrink-0"
              aria-hidden="true"
            >
              <BrandMark size={18} />
            </div>
            <div className="flex flex-col">
              <span className="font-label text-label-lg text-on-surface">
                Hi, {customerName}
              </span>
              <span className="font-body text-body-md text-muted">QueueSmart</span>
            </div>
          </div>

          <div className="flex items-center gap-xs">
            <LiveBadge ariaLabel="Live queue updates active" />
            <button
              type="button"
              aria-label="Account profile"
              aria-expanded={profileOpen}
              onClick={() => setProfileOpen((v) => !v)}
              className="inline-flex items-center justify-center w-[44px] h-[44px] rounded-md bg-surface text-on-surface border border-border hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <User className="w-6 h-6" aria-hidden="true" />
            </button>
          </div>

          {profileOpen && (
            <div className="absolute right-md top-[68px] z-20 w-64 bg-surface border border-border rounded-lg p-md shadow-md flex flex-col gap-sm">
              <div className="pb-xs border-b border-border">
                <p className="font-label text-label-md text-on-surface">{customerName}</p>
                <p className="font-body text-body-md text-muted truncate">{customerEmail}</p>
              </div>
              {customerToken && (
                <Link
                  to={customerToken.status === 'called' ? '/called' : '/token'}
                  onClick={() => setProfileOpen(false)}
                  className="flex items-center gap-xs px-sm py-xs rounded-md bg-primary-soft text-primary font-label text-label-md"
                >
                  <Ticket className="w-4 h-4" />
                  <span>Active token: {customerToken.token}</span>
                </Link>
              )}
              <Link
                to="/login"
                onClick={() => setProfileOpen(false)}
                className="flex items-center gap-xs px-sm py-xs rounded-md text-danger hover:bg-background font-label text-label-md"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign out</span>
              </Link>
            </div>
          )}
        </header>

        <main className="flex-1 px-md py-lg flex flex-col gap-lg">
          {/* Branch Dropdown & Open Status */}
          <section aria-label="Branch selection" className="flex flex-col gap-xs">
            <div className="flex items-center justify-between gap-sm">
              <label htmlFor="branch-select" className="font-label text-label-md text-on-surface">
                Selected branch
              </label>
              <span
                role="status"
                className="inline-flex items-center px-sm py-xs rounded-full bg-surface border border-success/40 text-success font-label text-label-md"
              >
                Open
              </span>
            </div>

            <div className="relative">
              <select
                id="branch-select"
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
                className="h-[48px] w-full pl-md pr-xl rounded-md bg-surface border border-border text-body-lg font-medium text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </div>
          </section>

          {/* Service Cards */}
          <section aria-label="Available services" className="flex flex-col gap-md">
            <div className="flex flex-col gap-xs">
              <h1 className="font-headline text-headline-md text-on-surface">
                Choose a service
              </h1>
              <p className="font-body text-body-md text-muted">
                Wait times update live based on counter speed.
              </p>
            </div>

            <div className="flex flex-col gap-sm">
              {services.map((svc) => {
                const Icon = SERVICE_ICONS[svc.icon] || Banknote;
                const peopleWaiting = svc.id === 'cash' ? waitingQueue.length : svc.baseWaiting;
                const waitMins = svc.id === 'cash' ? Math.max(4, waitingQueue.length) : svc.baseWaitMins;

                return (
                  <button
                    key={svc.id}
                    type="button"
                    onClick={() => handleSelectService(svc.id)}
                    className="w-full text-left block bg-surface border border-border rounded-lg p-md shadow-sm hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors duration-state-change"
                  >
                    <div className="flex items-start justify-between gap-sm mb-sm">
                      <div className="flex items-center gap-sm">
                        <div
                          className="w-11 h-11 rounded-md bg-primary-soft text-primary flex items-center justify-center shrink-0"
                          aria-hidden="true"
                        >
                          <Icon className="w-6 h-6" />
                        </div>
                        <div>
                          <h2 className="font-title text-title-md text-on-surface">
                            {svc.name}
                          </h2>
                          <p className="font-body text-body-md text-muted tabular-nums">
                            {peopleWaiting} people waiting
                          </p>
                        </div>
                      </div>
                      <span
                        role="status"
                        className={`inline-flex items-center px-sm py-xs rounded-full bg-surface border font-label text-label-md tabular-nums shrink-0 ${getBadgeStyle(
                          waitMins
                        )}`}
                      >
                        ~{waitMins} min
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-sm border-t border-border">
                      <span className="font-body text-body-md text-muted">
                        {svc.countersLabel}
                      </span>
                      <span className="inline-flex items-center gap-xs font-label text-label-md text-primary">
                        Select
                        <ChevronRight className="w-5 h-5" aria-hidden="true" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
