import { MapPin } from 'lucide-react';

function formatGpsSummary(location) {
  if (!location) return 'GPS unavailable';
  const { status, coords, accuracy } = location;
  if (status === 'granted' && coords) {
    const accText =
      typeof accuracy === 'number' && Number.isFinite(accuracy)
        ? ` (±${Math.round(accuracy)}m)`
        : '';
    return `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}${accText}`;
  }
  if (status === 'asking' || status === 'idle') return 'Checking GPS…';
  if (status === 'denied') return 'GPS permission denied';
  if (status === 'insecure') return 'GPS needs HTTPS';
  if (status === 'timeout') return 'GPS timed out';
  return 'GPS unavailable';
}

export function SyncStatusText({ lastSyncedAt, syncing = false, location }) {
  const gpsText = formatGpsSummary(location);
  const isOk = location?.status === 'granted' && Boolean(location?.coords);

  return (
    <span className="inline-flex flex-wrap items-center gap-x-xs gap-y-0.5 font-body text-xs text-muted">
      <span>
        {syncing
          ? 'Syncing…'
          : lastSyncedAt
            ? `Last synced: ${lastSyncedAt.toLocaleTimeString()}`
            : 'Auto-sync: 60s'}
      </span>
      <span aria-hidden="true">·</span>
      <span className="inline-flex items-center gap-1 tabular-nums">
        <MapPin
          className={`w-3.5 h-3.5 shrink-0 ${isOk ? 'text-success' : 'text-muted'}`}
          aria-hidden="true"
        />
        <span>{gpsText}</span>
      </span>
    </span>
  );
}
