import { AlertCircle, Bell, CheckCircle2, Info } from 'lucide-react';

const VARIANT_STYLES = {
  error: {
    container: 'bg-surface border-danger text-on-surface',
    title: 'text-danger',
    Icon: AlertCircle,
    iconClass: 'text-danger',
  },
  warning: {
    container: 'bg-surface border-warning/50 text-on-surface',
    title: 'text-warning',
    Icon: Bell,
    iconClass: 'text-warning',
  },
  success: {
    container: 'bg-surface border-success/40 text-on-surface',
    title: 'text-success',
    Icon: CheckCircle2,
    iconClass: 'text-success',
  },
  info: {
    container: 'bg-primary-soft border-primary/20 text-on-surface',
    title: 'text-primary',
    Icon: Info,
    iconClass: 'text-primary',
  },
};

export function AlertBanner({
  variant = 'error',
  title,
  message,
  action = null,
  className = '',
}) {
  if (!message) return null;
  const style = VARIANT_STYLES[variant] || VARIANT_STYLES.error;
  const Icon = style.Icon;

  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={`border rounded-lg p-md flex items-start justify-between gap-sm ${style.container} ${className}`}
    >
      <div className="flex items-start gap-sm min-w-0">
        <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${style.iconClass}`} aria-hidden="true" />
        <div className="flex flex-col gap-0.5 min-w-0">
          {title && <p className={`font-label text-label-md ${style.title}`}>{title}</p>}
          <p className="font-body text-body-md text-on-surface break-words">{message}</p>
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
