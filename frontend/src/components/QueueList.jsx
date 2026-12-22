import {
  formatMinutesSince,
  formatTokenNumber,
  getServiceLabel,
} from '../utils/formatters';
import { LiveBadge } from './LiveBadge';
import { StatusBadge } from './StatusBadge';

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
        <div className="p-lg flex flex-col gap-sm">
          <div className="h-12 rounded-md bg-background animate-pulse" />
          <div className="h-12 rounded-md bg-background animate-pulse" />
          <div className="h-12 rounded-md bg-background animate-pulse" />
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
            return (
              <li
                key={item.id}
                className={`flex items-center justify-between gap-md px-lg py-md ${
                  isNext ? 'bg-primary-soft' : ''
                }`}
              >
                <div className="min-w-0">
                  <p className="font-label text-label-lg text-on-surface tabular-nums">
                    {formatTokenNumber(item)}
                  </p>
                  <p
                    className={`font-body text-body-md truncate ${
                      isNext ? 'text-on-surface' : 'text-muted'
                    }`}
                  >
                    {item.user_email} · {formatMinutesSince(item.joined_at)}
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
