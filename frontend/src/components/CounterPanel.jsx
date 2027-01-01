import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BellRing,
  Check,
  Clock,
  MapPinOff,
  SkipForward,
  UserCheck,
} from 'lucide-react';
import { GRACE_SECONDS } from '../config';
import {
  formatCounterLabel,
  formatMinutesSince,
  formatTokenNumber,
  getServiceLabel,
  maskEmail,
} from '../utils/formatters';
import { StatusBadge } from './StatusBadge';

function getCustomerLabel(token) {
  if (!token) return 'Customer';
  if (token.customer_label) return token.customer_label;
  if (token.display_name) return token.display_name;
  if (token.user_email) return maskEmail(token.user_email);
  return 'Customer';
}

export function CounterPanel({
  counter,
  activeToken,
  nextWaitingToken,
  actionLoading = '',
  onCallNext,
  onRecall,
  onSkip,
  onComplete,
}) {
  const [graceRemaining, setGraceRemaining] = useState(GRACE_SECONDS);

  const activeTokenId = activeToken?.id || null;
  const activeStatus = activeToken?.status || null;

  useEffect(() => {
    if (activeStatus !== 'called' || !activeTokenId) {
      setGraceRemaining(GRACE_SECONDS);
      return undefined;
    }

    setGraceRemaining(GRACE_SECONDS);
    const timer = setInterval(() => {
      setGraceRemaining((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [activeTokenId, activeStatus]);

  if (!counter) return null;

  const hasActive = Boolean(
    activeToken && (activeToken.status === 'called' || activeToken.status === 'serving')
  );
  const isPaused = counter.status === 'paused' || counter.status === 'closed';
  const canCallNext = !hasActive && !isPaused;
  const canRecall = Boolean(activeToken && activeToken.status === 'called');
  const canSkip = Boolean(activeToken && activeToken.status === 'called');
  const canComplete = hasActive;
  const busy = Boolean(actionLoading);

  const graceMins = Math.floor(graceRemaining / 60);
  const graceSecs = String(graceRemaining % 60).padStart(2, '0');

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
            No customer currently at {formatCounterLabel(counter)}
          </h2>
          <p className="font-body text-body-md text-muted">
            {isPaused
              ? 'This counter is paused by the branch manager.'
              : nextWaitingToken
                ? `Token ${formatTokenNumber(nextWaitingToken)} (${getCustomerLabel(nextWaitingToken)}) is next in line.`
                : `No customers waiting for ${getServiceLabel(counter.service)}.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-md pt-xs">
          <button
            type="button"
            onClick={onCallNext}
            disabled={!canCallNext || busy}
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
            disabled={!canSkip || busy}
            className="inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-surface text-primary border border-primary hover:bg-primary-soft disabled:bg-disabled disabled:text-on-disabled disabled:border-border disabled:cursor-not-allowed"
          >
            <SkipForward className="w-5 h-5" aria-hidden="true" />
            <span className="font-label text-label-lg">Skip</span>
          </button>

          <button
            type="button"
            onClick={onComplete}
            disabled={!canComplete || busy}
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
        <div className="flex flex-wrap items-center gap-sm">
          <span className="font-label text-label-lg text-muted">
            {formatCounterLabel(counter)} · Now serving
          </span>
          <StatusBadge status={activeToken.status} />
          {activeToken.presence === 'unverified' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-warning/15 border border-warning/30 text-warning font-label text-xs">
              <MapPinOff className="w-3.5 h-3.5" aria-hidden="true" />
              Location unverified
            </span>
          )}
        </div>
        <div className="flex items-center gap-sm">
          {activeToken.status === 'called' && (
            <span
              className={`inline-flex items-center gap-xs px-sm py-xs rounded-full border font-label text-label-md tabular-nums ${
                graceRemaining <= 30
                  ? 'border-danger/40 text-danger bg-surface'
                  : 'border-warning/40 text-warning bg-surface'
              }`}
            >
              <Clock className="w-4 h-4" aria-hidden="true" />
              <span>
                Grace {graceMins}:{graceSecs}
              </span>
            </span>
          )}
          <span className="font-body text-body-md text-muted tabular-nums">
            Waited {formatMinutesSince(activeToken.joined_at)}
          </span>
        </div>
      </header>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-md py-md border-y border-border">
        <div className="min-w-0">
          <p className="font-display text-display-lg text-on-surface tabular-nums">
            {formatTokenNumber(activeToken)}
          </p>
          <p className="font-headline text-headline-md text-on-surface mt-xs truncate">
            {getCustomerLabel(activeToken)}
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
          disabled={!canCallNext || busy}
          className="inline-flex items-center justify-center gap-xs h-[44px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change disabled:bg-disabled disabled:text-on-disabled disabled:cursor-not-allowed"
        >
          <ArrowRight className="w-5 h-5" aria-hidden="true" />
          <span className="font-label text-label-lg">Call Next</span>
        </button>

        <button
          type="button"
          onClick={onRecall}
          disabled={!canRecall || busy}
          className="inline-flex items-center justify-center gap-xs h-[44px] px-md rounded-md bg-surface text-on-surface border border-border hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change disabled:bg-disabled disabled:text-on-disabled disabled:cursor-not-allowed"
        >
          <BellRing className="w-4 h-4" aria-hidden="true" />
          <span className="font-label text-label-md">
            {actionLoading === 'recall' ? 'Recalling...' : 'Recall'}
          </span>
        </button>

        <button
          type="button"
          onClick={onSkip}
          disabled={!canSkip || busy}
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
          disabled={!canComplete || busy}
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
