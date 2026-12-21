import { AlertTriangle } from 'lucide-react';
import { CircularProgress } from './CircularProgress';
import { StatusBadge } from './StatusBadge';

export function DistanceMeter({ geofence }) {
  if (!geofence || geofence.distanceMeters === null) return null;

  const {
    distanceMeters,
    accuracyMeters,
    radiusMeters,
    isClearlyOutside,
    isWeakGps,
    metersToGo,
  } = geofence;

  const roundedDistance = Math.round(distanceMeters);
  const roundedAccuracy = Math.round(accuracyMeters || 0);
  const withinRadius = distanceMeters <= radiusMeters;
  const ringScaleMax = Math.max(radiusMeters * 3, 150);
  const ringProgress = withinRadius
    ? 1
    : Math.max(0.1, Math.min(0.95, 1 - distanceMeters / ringScaleMax));

  const strokeColor = withinRadius
    ? '#12883E'
    : isClearlyOutside
      ? '#A56A07'
      : '#1D4ED8';

  return (
    <div className="flex flex-col items-center text-center gap-sm w-full">
      <CircularProgress
        progress={ringProgress}
        strokeColor={strokeColor}
        size={112}
        radius={48}
        strokeWidth={8}
      >
        <span className="font-headline text-headline-md text-on-surface tabular-nums">
          {roundedDistance} m
        </span>
      </CircularProgress>

      <div className="flex flex-wrap items-center justify-center gap-xs">
        <StatusBadge
          tone={withinRadius ? 'success' : isClearlyOutside ? 'warning' : 'primary'}
          label={withinRadius ? 'Within range' : isClearlyOutside ? 'Too far' : 'Near boundary'}
        />
        <span className="inline-flex items-center px-sm py-xs rounded-full bg-background border border-border font-body text-body-md text-muted tabular-nums">
          GPS &plusmn; {roundedAccuracy} m
        </span>
      </div>

      <p className="font-title text-title-md text-on-surface tabular-nums">
        {roundedDistance} m away
      </p>

      {!withinRadius ? (
        <p
          className={`font-label text-label-md tabular-nums ${
            isClearlyOutside ? 'text-warning' : 'text-primary'
          }`}
        >
          Move closer: {metersToGo} m to go
        </p>
      ) : (
        <p className="font-body text-body-md text-success">
          Inside {radiusMeters} m check-in zone
        </p>
      )}

      {isWeakGps && (
        <div
          role="status"
          className="w-full p-sm rounded-md bg-background border border-warning/40 flex items-start gap-xs text-left"
        >
          <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" aria-hidden="true" />
          <p className="font-body text-body-md text-on-surface">
            Weak GPS signal (&plusmn;{roundedAccuracy} m). You can still try scanning the entrance
            QR.
          </p>
        </div>
      )}
    </div>
  );
}
