import { Banknote, ChevronRight, Landmark, UserPlus } from 'lucide-react';
import { getServiceCountersLabel, getServiceLabel, SERVICE_METADATA } from '../utils/formatters';
import { StatusBadge } from './StatusBadge';

const SERVICE_ICONS = {
  banknote: Banknote,
  'user-plus': UserPlus,
  landmark: Landmark,
};

function getEtaTone(etaMinutes) {
  if (etaMinutes < 10) return 'success';
  if (etaMinutes <= 25) return 'warning';
  return 'danger';
}

export function ServiceCard({
  service,
  waiting = 0,
  etaMinutes = 0,
  disabled = false,
  onSelect,
  onJoin,
}) {
  const iconName = SERVICE_METADATA[service]?.icon || 'banknote';
  const Icon = SERVICE_ICONS[iconName] || Banknote;
  const label = getServiceLabel(service);
  const countersLabel = getServiceCountersLabel(service);
  const handleSelect = onSelect || onJoin;

  return (
    <article className="bg-surface border border-border rounded-lg p-md shadow-sm flex flex-col gap-sm">
      <div className="flex items-start justify-between gap-sm">
        <div className="flex items-center gap-sm min-w-0">
          <div
            className="w-11 h-11 rounded-md bg-primary-soft text-primary flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <Icon className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="font-title text-title-md text-on-surface truncate">{label}</h2>
            <p className="font-body text-body-md text-muted tabular-nums">
              {waiting} {waiting === 1 ? 'person' : 'people'} waiting
            </p>
          </div>
        </div>
        <StatusBadge tone={getEtaTone(etaMinutes)} label={`~${etaMinutes} min`} />
      </div>

      <div className="flex items-center justify-between gap-sm pt-sm border-t border-border">
        <span className="font-body text-body-md text-muted">{countersLabel}</span>
        <button
          type="button"
          onClick={() => handleSelect?.(service)}
          disabled={disabled}
          className="inline-flex items-center justify-center gap-xs h-[44px] px-md rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change disabled:bg-disabled disabled:text-on-disabled disabled:cursor-not-allowed"
        >
          <span>Check in</span>
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}
