import { useEffect, useState } from 'react';
import { subscribeConnectionStatus } from '../api';

const STATUS_META = {
  live: {
    label: 'Live',
    dotClass: 'bg-success animate-pulse',
    borderClass: 'border-border text-on-surface',
    ariaLabel: 'Live connection active',
  },
  reconnecting: {
    label: 'Reconnecting...',
    dotClass: 'bg-warning animate-pulse',
    borderClass: 'border-warning/40 text-warning',
    ariaLabel: 'Reconnecting to live updates',
  },
  offline: {
    label: 'Offline',
    dotClass: 'bg-danger',
    borderClass: 'border-danger/40 text-danger',
    ariaLabel: 'Live updates offline',
  },
};

export function ConnectionBadge({ orgId }) {
  const [status, setStatus] = useState('offline');

  useEffect(() => {
    if (!orgId) {
      setStatus('offline');
      return undefined;
    }
    return subscribeConnectionStatus(orgId, setStatus);
  }, [orgId]);

  const meta = STATUS_META[status] || STATUS_META.offline;

  return (
    <span
      role="status"
      aria-label={meta.ariaLabel}
      data-connection-status={status}
      className={`inline-flex items-center gap-xs px-sm py-xs rounded-full bg-surface border shrink-0 ${meta.borderClass}`}
    >
      <span className={`w-2.5 h-2.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
      <span className="font-label text-label-md whitespace-nowrap">{meta.label}</span>
    </span>
  );
}
