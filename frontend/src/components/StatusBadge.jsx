const STATUS_STYLES = {
  waiting: 'bg-primary-soft border-primary/20 text-primary',
  called: 'bg-surface border-success/40 text-success',
  serving: 'bg-surface border-success/40 text-success',
  busy: 'bg-surface border-warning/40 text-warning',
  done: 'bg-background border-border text-muted',
  skipped: 'bg-surface border-danger/40 text-danger',
  idle: 'bg-background border-border text-muted',
  closed: 'bg-background border-border text-muted',
  open: 'bg-surface border-success/40 text-success',
};

const STATUS_LABELS = {
  waiting: 'Waiting',
  called: 'Called',
  serving: 'Serving',
  busy: 'Busy',
  done: 'Done',
  skipped: 'Skipped',
  idle: 'Idle',
  closed: 'Closed',
  open: 'Open',
};

export function StatusBadge({ status, label, tone, className = '' }) {
  let badgeClass = STATUS_STYLES[status] || 'bg-background border-border text-muted';

  if (tone === 'success') {
    badgeClass = 'bg-surface border-success/40 text-success';
  } else if (tone === 'warning') {
    badgeClass = 'bg-surface border-warning/40 text-warning';
  } else if (tone === 'danger') {
    badgeClass = 'bg-surface border-danger/40 text-danger';
  } else if (tone === 'primary') {
    badgeClass = 'bg-primary-soft border-primary/20 text-primary';
  }

  const displayLabel = label ?? STATUS_LABELS[status] ?? status;

  return (
    <span
      role="status"
      className={`inline-flex items-center px-sm py-xs rounded-full border font-label text-label-md tabular-nums whitespace-nowrap shrink-0 ${badgeClass} ${className}`}
    >
      {displayLabel}
    </span>
  );
}
