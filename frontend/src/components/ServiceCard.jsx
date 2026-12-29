import { Banknote, ChevronRight, Landmark, Layers, ShieldCheck, UserPlus } from 'lucide-react';
import {
  formatEstimatedWait,
  getServiceCountersLabel,
  getServiceLabel,
  SERVICE_METADATA,
} from '../utils/formatters';
import { StatusBadge } from './StatusBadge';

const SERVICE_ICONS = {
  banknote: Banknote,
  'user-plus': UserPlus,
  'shield-check': ShieldCheck,
  landmark: Landmark,
  layers: Layers,
};

function getEtaTone(etaMinutes) {
  if (etaMinutes < 10) return 'success';
  if (etaMinutes <= 25) return 'warning';
  return 'danger';
}

function getCounterStatusDotClass(status) {
  if (status === 'busy') return 'bg-warning';
  if (status === 'idle') return 'bg-success';
  return 'bg-muted';
}

export function ServiceCard({
  service,
  label: customLabel,
  prefix,
  waiting = 0,
  etaMinutes = 0,
  estimatedWaitSeconds,
  estimatedWaitMinutes,
  counters,
  actionLabel = 'Check in',
  disabled = false,
  joining = false,
  onSelect,
  onJoin,
}) {
  const iconName = SERVICE_METADATA[service]?.icon || 'layers';
  const Icon = SERVICE_ICONS[iconName] || Layers;
  const label = customLabel || getServiceLabel(service);
  const effectiveEtaMinutes =
    estimatedWaitMinutes ??
    (estimatedWaitSeconds !== undefined && estimatedWaitSeconds !== null
      ? Math.ceil(estimatedWaitSeconds / 60)
      : etaMinutes);
  const etaText = formatEstimatedWait({
    estimated_wait_seconds: estimatedWaitSeconds,
    estimated_wait_minutes: estimatedWaitMinutes,
    eta_minutes: etaMinutes,
  });
  const hasCounterList = Array.isArray(counters) && counters.length > 0;
  const fallbackCountersLabel = getServiceCountersLabel(service);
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
            <div className="flex items-center gap-1.5 min-w-0">
              <h2 className="font-title text-title-md text-on-surface truncate">{label}</h2>
              {prefix && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-primary-soft text-primary font-label text-xs shrink-0">
                  {prefix}
                </span>
              )}
            </div>
            <p className="font-body text-body-md text-muted tabular-nums">
              {waiting} {waiting === 1 ? 'person' : 'people'} waiting
            </p>
          </div>
        </div>
        <StatusBadge tone={getEtaTone(effectiveEtaMinutes)} label={etaText} />
      </div>

      <div className="flex items-center justify-between gap-sm pt-sm border-t border-border flex-wrap">
        {hasCounterList ? (
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {counters.map((counter) => (
              <span
                key={counter.id}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-surface-muted border border-border font-body text-xs text-on-surface"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${getCounterStatusDotClass(counter.status)}`}
                  aria-hidden="true"
                />
                <span>{counter.label || `Counter ${counter.id}`}</span>
                <span className="text-muted capitalize">({counter.status})</span>
              </span>
            ))}
          </div>
        ) : (
          <span className="font-body text-body-md text-muted">{fallbackCountersLabel}</span>
        )}
        <button
          type="button"
          onClick={() => handleSelect?.(service)}
          disabled={disabled || joining}
          className="inline-flex items-center justify-center gap-xs h-[44px] px-md rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change disabled:bg-disabled disabled:text-on-disabled disabled:cursor-not-allowed ml-auto"
        >
          <span>{joining ? 'Joining...' : actionLabel}</span>
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}
