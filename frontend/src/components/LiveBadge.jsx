export function LiveBadge({ label = 'Live', ariaLabel = 'Live updates active', large = false }) {
  return (
    <span
      role="status"
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-xs ${
        large ? 'px-md' : 'px-sm'
      } py-xs rounded-full bg-surface border border-border text-on-surface shrink-0`}
    >
      <span
        className={`${large ? 'w-3 h-3' : 'w-2.5 h-2.5'} rounded-full bg-success animate-pulse`}
        aria-hidden="true"
      />
      <span className={large ? 'font-label text-label-lg' : 'font-label text-label-md'}>
        {label}
      </span>
    </span>
  );
}
