import { useState } from 'react';
import {
  formatEstimatedWait,
  formatExpectedTurn,
  formatTokenNumber,
  getOrdinal,
  getServiceLabel,
} from '../utils/formatters';
import { StatusBadge } from './StatusBadge';

export function TokenCard({ token, leaving = false, onLeave }) {
  const [confirmingLeave, setConfirmingLeave] = useState(false);

  if (!token) return null;

  const displayToken = formatTokenNumber(token);
  const progressPct =
    typeof token.position === 'number' && token.position > 0
      ? Math.max(15, Math.min(95, 100 - (token.position - 1) * 14))
      : 100;

  return (
    <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col items-center text-center gap-md">
      <span className="font-label text-label-md text-muted">Your token number</span>

      <p className="font-display text-display-lg text-on-surface tabular-nums tracking-tight">
        {displayToken}
      </p>

      <p className="font-title text-title-md text-on-surface">
        {getServiceLabel(token.service)}
      </p>

      <StatusBadge status={token.status} className="px-md" />

      {/* Progress Bar */}
      <div className="w-full pt-xs">
        <div className="w-full h-2.5 rounded-full bg-background border border-border overflow-hidden">
          <div
            className="h-full bg-primary rounded-full transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Three Status Rows */}
      <dl className="w-full divide-y divide-border border-t border-border pt-xs text-left">
        <div className="flex items-center justify-between py-sm">
          <dt className="font-body text-body-md text-muted">Position</dt>
          <dd className="font-label text-label-lg text-on-surface tabular-nums">
            {typeof token.position === 'number' && token.position > 0
              ? `${getOrdinal(token.position)} in line`
              : 'Next up'}
          </dd>
        </div>
        <div className="flex items-center justify-between py-sm">
          <dt className="font-body text-body-md text-muted">Estimated wait</dt>
          <dd className="font-label text-label-lg text-on-surface tabular-nums">
            {formatEstimatedWait(token)}
          </dd>
        </div>
        <div className="flex items-center justify-between py-sm">
          <dt className="font-body text-body-md text-muted">Expected turn</dt>
          <dd className="font-label text-label-lg text-on-surface tabular-nums">
            {formatExpectedTurn(token.estimated_wait_minutes ?? token.eta_minutes)}
          </dd>
        </div>
      </dl>

      {onLeave && (
        <div className="w-full pt-xs">
          {!confirmingLeave ? (
            <button
              type="button"
              onClick={() => setConfirmingLeave(true)}
              disabled={leaving}
              className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-surface text-danger border border-danger hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2 transition-colors duration-state-change disabled:opacity-60"
            >
              <span className="font-label text-label-lg">Leave queue</span>
            </button>
          ) : (
            <div className="w-full p-sm rounded-md bg-background border border-danger/30 flex flex-col gap-sm">
              <p className="font-body text-body-md text-on-surface">
                Are you sure you want to give up token {displayToken}?
              </p>
              <div className="flex items-center gap-xs">
                <button
                  type="button"
                  onClick={() => setConfirmingLeave(false)}
                  disabled={leaving}
                  className="flex-1 h-[44px] px-md rounded-md bg-surface text-on-surface border border-border font-label text-label-md hover:bg-background"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => onLeave()}
                  disabled={leaving}
                  className="flex-1 h-[44px] px-md rounded-md bg-danger text-on-primary font-label text-label-md hover:opacity-95 disabled:opacity-60"
                >
                  {leaving ? 'Leaving...' : 'Confirm leave'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
