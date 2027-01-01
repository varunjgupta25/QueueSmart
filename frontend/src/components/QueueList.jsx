import { MapPinOff } from 'lucide-react';
import {
  formatMinutesSince,
  formatTokenNumber,
  getServiceLabel,
  maskEmail,
} from '../utils/formatters';
import { LiveBadge } from './LiveBadge';
import { QueueListSkeleton } from './Skeletons';
import { StatusBadge } from './StatusBadge';

function getCustomerLabel(item) {
  if (item?.customer_label) return item.customer_label;
  if (item?.display_name) return item.display_name;
  if (item?.user_email) return maskEmail(item.user_email);
  return 'Customer';
}

export function QueueList({ tokens = [], service, loading = false }) {
  const waitingTokens = tokens
    .filter((t) => t.status === 'waiting')
    .sort((a, b) => a.number - b.number);

  return (
    <div className="bg-surface border border-border rounded-lg shadow-sm overflow-hidden">
      <header className="px-lg py-md border-b border-border flex items-center justify-between gap-sm">
        <div className="min-w-0">
          <h2 className="font-title text-title-md text-on-surface tabular-nums">
            Waiting ({waitingTokens.length})
          </h2>
          {service && (
            <p className="font-body text-body-md text-muted truncate">
              {getServiceLabel(service)}
            </p>
          )}
        </div>
        <LiveBadge />
      </header>

      {loading ? (
        <div className="p-lg">
          <QueueListSkeleton rows={3} />
        </div>
      ) : waitingTokens.length === 0 ? (
        <div className="p-xl text-center">
          <p className="font-title text-title-md text-on-surface">Queue is empty</p>
          <p className="font-body text-body-md text-muted mt-xs">
            No customers are currently waiting for this service.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {waitingTokens.map((item, idx) => {
            const isNext = idx === 0;
            const unverified = item.presence === 'unverified';
            return (
              <li
                key={item.id}
                className={`flex items-center justify-between gap-md px-lg py-md ${
                  isNext ? 'bg-primary-soft' : ''
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-xs">
                    <p className="font-label text-label-lg text-on-surface tabular-nums">
                      {formatTokenNumber(item)}
                    </p>
                    {unverified && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-warning/15 border border-warning/30 text-warning font-label text-xs">
                        <MapPinOff className="w-3 h-3" aria-hidden="true" />
                        Location unverified
                      </span>
                    )}
                  </div>
                  <p
                    className={`font-body text-body-md truncate ${
                      isNext ? 'text-on-surface' : 'text-muted'
                    }`}
                  >
                    {getCustomerLabel(item)} · {formatMinutesSince(item.joined_at)}
                  </p>
                </div>
                <StatusBadge
                  status={item.status}
                  label={isNext ? 'Next' : 'Waiting'}
                  tone={isNext ? 'primary' : undefined}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
