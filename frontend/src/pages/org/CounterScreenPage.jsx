import { Link } from 'react-router-dom';
import { ArrowRight, Check, SkipForward, UserCheck } from 'lucide-react';
import { BrandMark } from '../../components/BrandMark';
import { LiveBadge } from '../../components/LiveBadge';
import { useQueue } from '../../context/QueueContext';

export function CounterScreenPage() {
  const {
    selectedBranch,
    staffUser,
    nowServing,
    waitingQueue,
    callNextAtCounter,
    skipCurrentAtCounter,
    completeCurrentAtCounter,
  } = useQueue();

  const nextCandidate = waitingQueue[0] || null;

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      {/* Top Navbar */}
      <header className="bg-surface border-b border-border px-xl py-md flex flex-wrap items-center justify-between gap-md">
        <div className="flex flex-wrap items-center gap-md">
          <div className="flex items-center gap-sm">
            <div
              className="w-9 h-9 rounded-md bg-primary flex items-center justify-center text-on-primary shrink-0"
              aria-hidden="true"
            >
              <BrandMark size={20} />
            </div>
            <span className="font-title text-title-md text-on-surface">QueueSmart</span>
          </div>

          <span className="hidden sm:inline-block h-6 w-px bg-border" aria-hidden="true" />

          <div className="flex flex-wrap items-center gap-sm">
            <span className="font-label text-label-lg text-on-surface">
              {selectedBranch.name}
            </span>
            <span className="inline-flex items-center px-sm py-xs rounded-full bg-primary-soft text-primary font-label text-label-md whitespace-nowrap shrink-0">
              Counter {staffUser.counterNumber}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-md shrink-0">
          <nav aria-label="Portal shortcuts" className="flex items-center gap-sm">
            <Link
              to="/staff/dashboard"
              className="font-label text-label-md text-muted hover:text-primary px-xs py-xs rounded-sm"
            >
              Dashboard
            </Link>
            <Link
              to="/staff/qr"
              className="font-label text-label-md text-muted hover:text-primary px-xs py-xs rounded-sm"
            >
              Entrance QR
            </Link>
          </nav>
          <span className="font-body text-body-md text-muted whitespace-nowrap">
            {staffUser.name}
          </span>
          <Link
            to="/staff/login"
            className="inline-flex items-center justify-center h-[44px] px-md rounded-md bg-surface text-primary border border-primary hover:bg-primary-soft transition-colors duration-state-change whitespace-nowrap shrink-0"
          >
            <span className="font-label text-label-md">Sign out</span>
          </Link>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto p-xl grid grid-cols-1 lg:grid-cols-3 gap-lg items-start">
        {/* Left 2 Columns: Active CounterPanel or Empty State */}
        <div className="lg:col-span-2 flex flex-col gap-lg">
          {nowServing ? (
            <section aria-label="Now serving">
              <article className="bg-surface border border-border rounded-lg p-xl shadow-sm flex flex-col gap-lg">
                <header className="flex flex-wrap items-center justify-between gap-md">
                  <div className="flex items-center gap-sm">
                    <span className="font-label text-label-lg text-muted">Now serving</span>
                    <span
                      role="status"
                      className="inline-flex items-center px-sm py-xs rounded-full bg-surface border border-success/40 text-success font-label text-label-md whitespace-nowrap shrink-0"
                    >
                      In progress
                    </span>
                  </div>
                  <span className="font-body text-body-md text-muted tabular-nums">
                    Called at {nowServing.calledAt}
                  </span>
                </header>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-md py-md border-y border-border">
                  <div>
                    <p className="font-display text-display-lg text-on-surface tabular-nums">
                      {nowServing.token}
                    </p>
                    <p className="font-headline text-headline-md text-on-surface mt-xs">
                      {nowServing.customerName}
                    </p>
                  </div>
                  <div className="flex flex-col sm:items-end gap-xs">
                    <span className="font-title text-title-md text-on-surface">
                      {nowServing.serviceName}
                    </span>
                    <span className="font-body text-body-lg text-muted tabular-nums">
                      Waited {nowServing.waitedMins} min
                    </span>
                  </div>
                </div>

                <footer className="flex flex-wrap items-center gap-md">
                  <button
                    type="button"
                    onClick={callNextAtCounter}
                    disabled={waitingQueue.length === 0}
                    className={`inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md transition-opacity duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
                      waitingQueue.length === 0
                        ? 'bg-disabled text-on-disabled cursor-not-allowed'
                        : 'bg-primary text-on-primary hover:opacity-95'
                    }`}
                  >
                    <ArrowRight className="w-5 h-5" aria-hidden="true" />
                    <span className="font-label text-label-lg">Call Next</span>
                  </button>

                  <button
                    type="button"
                    onClick={skipCurrentAtCounter}
                    className="inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-surface text-primary border border-primary hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
                  >
                    <SkipForward className="w-5 h-5" aria-hidden="true" />
                    <span className="font-label text-label-lg">Skip</span>
                  </button>

                  <button
                    type="button"
                    onClick={completeCurrentAtCounter}
                    className="inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-success text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success focus-visible:ring-offset-2 transition-opacity duration-state-change ml-auto"
                  >
                    <Check className="w-5 h-5" aria-hidden="true" />
                    <span className="font-label text-label-lg">Complete</span>
                  </button>
                </footer>
              </article>
            </section>
          ) : (
            /* Empty State CounterPanel */
            <section aria-label="Idle counter empty state" className="flex flex-col gap-xs">
              <article className="bg-surface border border-border rounded-lg p-xl shadow-sm flex flex-col items-center text-center gap-md">
                <div
                  className="w-12 h-12 rounded-full bg-primary-soft text-primary flex items-center justify-center"
                  aria-hidden="true"
                >
                  <UserCheck className="w-6 h-6" />
                </div>
                <div className="flex flex-col gap-xs">
                  <h2 className="font-title text-title-md text-on-surface">
                    No customer currently at Counter {staffUser.counterNumber}
                  </h2>
                  <p className="font-body text-body-md text-muted">
                    {nextCandidate
                      ? `Token ${nextCandidate.token} is next in line and within 50 m of the branch.`
                      : 'The waiting queue is currently empty.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={callNextAtCounter}
                  disabled={!nextCandidate}
                  className={`inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md transition-opacity duration-state-change ${
                    nextCandidate
                      ? 'bg-primary text-on-primary hover:opacity-95'
                      : 'bg-disabled text-on-disabled cursor-not-allowed'
                  }`}
                >
                  <span className="font-label text-label-lg">Call Next</span>
                </button>
              </article>
            </section>
          )}
        </div>

        {/* Right Column: QueueList */}
        <aside aria-label="Waiting queue list">
          <div className="bg-surface border border-border rounded-lg shadow-sm overflow-hidden">
            <header className="px-lg py-md border-b border-border flex items-center justify-between gap-sm">
              <h2 className="font-title text-title-md text-on-surface tabular-nums">
                Waiting ({waitingQueue.length})
              </h2>
              <LiveBadge />
            </header>

            {waitingQueue.length === 0 ? (
              <div className="p-lg text-center">
                <p className="font-body text-body-md text-muted">
                  No customers waiting in queue.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {waitingQueue.slice(0, 8).map((item, idx) => {
                  const isNext = idx === 0;
                  return (
                    <li
                      key={item.token}
                      className={`flex items-center justify-between gap-md px-lg py-md ${
                        isNext ? 'bg-primary-soft' : ''
                      }`}
                    >
                      <div>
                        <p className="font-label text-label-lg text-on-surface tabular-nums">
                          {item.token}
                        </p>
                        <p
                          className={`font-body text-body-md tabular-nums ${
                            isNext ? 'text-on-surface' : 'text-muted'
                          }`}
                        >
                          {item.serviceLabel} · {item.waitMins} min
                        </p>
                      </div>
                      <span
                        className={`font-label text-label-md px-sm py-xs rounded-full border ${
                          isNext
                            ? 'text-primary bg-surface border-primary/20'
                            : 'text-muted bg-background border-border'
                        }`}
                      >
                        {isNext ? 'Next' : 'Waiting'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
