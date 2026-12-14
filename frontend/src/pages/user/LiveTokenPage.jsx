import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { LiveBadge } from '../../components/LiveBadge';
import { useQueue } from '../../context/QueueContext';

export function LiveTokenPage() {
  const { selectedBranch, customerToken, leaveQueue } = useQueue();
  const navigate = useNavigate();

  useEffect(() => {
    if (customerToken?.status === 'called') {
      navigate('/called');
    }
  }, [customerToken?.status, navigate]);

  const handleLeaveQueue = () => {
    leaveQueue();
    navigate('/services');
  };

  if (!customerToken) {
    return (
      <div className="min-h-screen bg-background text-on-surface font-body">
        <main className="min-h-screen w-full max-w-[390px] mx-auto px-md py-lg flex flex-col items-center justify-center text-center gap-md">
          <div className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md w-full">
            <h1 className="font-headline text-headline-md text-on-surface">
              No active queue token
            </h1>
            <p className="font-body text-body-md text-muted">
              Select a branch and service to check in and get a live token.
            </p>
            <Link
              to="/services"
              className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary font-label text-label-lg"
            >
              Choose a service
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <main className="min-h-screen w-full max-w-[390px] mx-auto px-md py-lg flex flex-col justify-between gap-lg">
        <div className="flex flex-col gap-lg">
          {/* Top Bar with Live Indicator */}
          <header className="flex items-center justify-between gap-sm">
            <div className="flex flex-col">
              <span className="font-label text-label-lg text-on-surface">
                {selectedBranch.bank}
              </span>
              <span className="font-body text-body-md text-muted">
                {selectedBranch.shortBranch}
              </span>
            </div>
            <LiveBadge ariaLabel="Live connection active" />
          </header>

          {/* TokenCard */}
          <section aria-label="Your queue token">
            <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col items-center text-center gap-md">
              <span className="font-label text-label-md text-muted">
                Your token number
              </span>

              <p className="font-display text-display-lg text-on-surface tabular-nums tracking-tight">
                {customerToken.token}
              </p>

              <p className="font-title text-title-md text-on-surface">
                {customerToken.serviceName}
              </p>

              <span
                role="status"
                className="inline-flex items-center px-md py-xs rounded-full bg-primary-soft text-primary font-label text-label-md"
              >
                {customerToken.status === 'on_my_way' ? 'On my way' : 'Waiting'}
              </span>

              {/* Progress Bar */}
              <div className="w-full pt-xs">
                <div className="w-full h-2.5 rounded-full bg-background border border-border overflow-hidden">
                  <div
                    className="h-full bg-primary rounded-full transition-all duration-300"
                    style={{ width: `${customerToken.progressPct}%` }}
                  />
                </div>
              </div>

              {/* Three Status Rows */}
              <dl className="w-full divide-y divide-border border-t border-border pt-xs text-left">
                <div className="flex items-center justify-between py-sm">
                  <dt className="font-body text-body-md text-muted">Position</dt>
                  <dd className="font-label text-label-lg text-on-surface tabular-nums">
                    {customerToken.positionLabel}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-sm">
                  <dt className="font-body text-body-md text-muted">Estimated wait</dt>
                  <dd className="font-label text-label-lg text-on-surface tabular-nums">
                    ~{customerToken.estWait} min
                  </dd>
                </div>
                <div className="flex items-center justify-between py-sm">
                  <dt className="font-body text-body-md text-muted">Expected turn</dt>
                  <dd className="font-label text-label-lg text-on-surface tabular-nums">
                    {customerToken.expectedTurn}
                  </dd>
                </div>
              </dl>
            </article>
          </section>

          {/* Reassurance Copy */}
          <div className="bg-primary-soft border border-primary/20 rounded-lg p-md flex items-start gap-sm">
            <Bell className="w-6 h-6 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <p className="font-body text-body-md text-on-surface text-pretty">
              We&apos;ll alert you 5 minutes before your turn. You can wait anywhere.
            </p>
          </div>
        </div>

        {/* Bottom Destructive-Outline Button */}
        <footer className="pt-md pb-sm">
          <button
            type="button"
            onClick={handleLeaveQueue}
            className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-surface text-danger border border-danger hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">Leave queue</span>
          </button>
        </footer>
      </main>
    </div>
  );
}
