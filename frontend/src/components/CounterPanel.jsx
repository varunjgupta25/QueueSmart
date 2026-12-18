import { ArrowRight, Check, SkipForward, UserCheck } from 'lucide-react';
import { formatMinutesSince, getServiceLabel } from '../utils/formatters';
import { StatusBadge } from './StatusBadge';

export function CounterPanel({
  counter,
  activeToken,
  nextWaitingToken,
  actionLoading = '',
  onCallNext,
  onSkip,
  onComplete,
}) {
  if (!counter) return null;

  const hasActive = Boolean(
    activeToken && (activeToken.status === 'called' || activeToken.status === 'serving')
  );
  const busy = Boolean(actionLoading);

  if (!hasActive) {
    return (
      <article className="bg-surface border border-border rounded-lg p-xl shadow-sm flex flex-col items-center text-center gap-md">
        <div
          className="w-12 h-12 rounded-full bg-primary-soft text-primary flex items-center justify-center"
          aria-hidden="true"
        >
          <UserCheck className="w-6 h-6" />
        </div>
        <div className="flex flex-col gap-xs">
          <h2 className="font-title text-title-md text-on-surface">
            No customer currently at Counter {counter.id}
          </h2>
          <p className="font-body text-body-md text-muted">
            {nextWaitingToken
              ? `Token ${nextWaitingToken.id} (${nextWaitingToken.user_email}) is next in line.`
              : `No customers waiting for ${getServiceLabel(counter.service)}.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-md pt-xs">
          <button
            type="button"
            onClick={onCallNext}
            disabled={hasActive || busy}
            className="inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change disabled:bg-disabled disabled:text-on-disabled disabled:cursor-not-allowed"
          >
            <ArrowRight className="w-5 h-5" aria-hidden="true" />
            <span className="font-label text-label-lg">
              {actionLoading === 'call' ? 'Calling...' : 'Call Next'}
            </span>
          </button>

          <button
            type="button"
            onClick={onSkip}
            disabled={!hasActive || busy}
            className="inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-surface text-primary border border-primary hover:bg-primary-soft disabled:bg-disabled disabled:text-on-disabled disabled:border-border disabled:cursor-not-allowed"
          >
            <SkipForward className="w-5 h-5" aria-hidden="true" />
            <span className="font-label text-label-lg">Skip</span>
          </button>

          <button
            type="button"
            onClick={onComplete}
            disabled={!hasActive || busy}
            className="inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-success text-on-primary hover:opacity-95 disabled:bg-disabled disabled:text-on-disabled disabled:cursor-not-allowed"
          >
            <Check className="w-5 h-5" aria-hidden="true" />
            <span className="font-label text-label-lg">Complete</span>
          </button>
        </div>
      </article>
    );
  }

  return (
    <article className="bg-surface border border-border rounded-lg p-xl shadow-sm flex flex-col gap-lg">
      <header className="flex flex-wrap items-center justify-between gap-md">
        <div className="flex items-center gap-sm">
          <span className="font-label text-label-lg text-muted">
            Counter {counter.id} · Now serving
          </span>
          <StatusBadge status={activeToken.status} />
        </div>
        <span className="font-body text-body-md text-muted tabular-nums">
          Waited {formatMinutesSince(activeToken.joined_at)}
        </span>
      </header>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-md py-md border-y border-border">
        <div className="min-w-0">
          <p className="font-display text-display-lg text-on-surface tabular-nums">
            {activeToken.id}
          </p>
          <p className="font-headline text-headline-md text-on-surface mt-xs truncate">
            {activeToken.user_email}
          </p>
        </div>
        <div className="flex flex-col sm:items-end gap-xs">
          <span className="font-title text-title-md text-on-surface">
            {getServiceLabel(activeToken.service)}
          </span>
          <span className="font-body text-body-md text-muted tabular-nums">
            Token #{activeToken.number}
          </span>
        </div>
      </div>

      <footer className="flex flex-wrap items-center gap-md">
        <button
          type="button"
          onClick={onCallNext}
          disabled={hasActive || busy}
          className="inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change disabled:bg-disabled disabled:text-on-disabled disabled:cursor-not-allowed"
        >
          <ArrowRight className="w-5 h-5" aria-hidden="true" />
          <span className="font-label text-label-lg">Call Next</span>
        </button>

        <button
          type="button"
          onClick={onSkip}
          disabled={!hasActive || busy}
          className="inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-surface text-primary border border-primary hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change disabled:bg-disabled disabled:text-on-disabled disabled:border-border disabled:cursor-not-allowed"
        >
          <SkipForward className="w-5 h-5" aria-hidden="true" />
          <span className="font-label text-label-lg">
            {actionLoading === 'skip' ? 'Skipping...' : 'Skip'}
          </span>
        </button>

        <button
          type="button"
          onClick={onComplete}
          disabled={!hasActive || busy}
          className="inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-success text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success focus-visible:ring-offset-2 transition-opacity duration-state-change ml-auto disabled:bg-disabled disabled:text-on-disabled disabled:cursor-not-allowed"
        >
          <Check className="w-5 h-5" aria-hidden="true" />
          <span className="font-label text-label-lg">
            {actionLoading === 'complete' ? 'Completing...' : 'Complete'}
          </span>
        </button>
      </footer>
    </article>
  );
}
