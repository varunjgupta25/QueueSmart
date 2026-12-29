export const SERVICE_METADATA = {
  cash: {
    label: 'Cash Deposit & Withdrawal',
    countersLabel: 'Counters 1, 2, 4',
    icon: 'banknote',
  },
  account: {
    label: 'Account Opening',
    countersLabel: 'Counter 3',
    icon: 'user-plus',
  },
  loan: {
    label: 'Loan Enquiry',
    countersLabel: 'Counter 5',
    icon: 'landmark',
  },
  kyc: {
    label: 'KYC Verification',
    countersLabel: 'KYC Desk',
    icon: 'shield-check',
  },
};

export function getServiceLabel(service, catalog = null) {
  if (!service) return '';
  if (catalog) {
    if (typeof catalog.get === 'function' && catalog.get(service)?.name) {
      return catalog.get(service).name;
    }
    if (Array.isArray(catalog)) {
      const matched = catalog.find((item) => (item.id || item.service) === service);
      if (matched?.name || matched?.label) return matched.name || matched.label;
    } else if (typeof catalog === 'object' && catalog[service]) {
      const entry = catalog[service];
      if (typeof entry === 'string') return entry;
      if (entry?.name || entry?.label) return entry.name || entry.label;
    }
  }
  if (SERVICE_METADATA[service]?.label) {
    return SERVICE_METADATA[service].label;
  }
  return String(service)
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function getServiceCountersLabel(service) {
  return SERVICE_METADATA[service]?.countersLabel || '';
}

export function formatCounterLabel(counter) {
  if (!counter) return 'Counter';
  if (typeof counter === 'string' || typeof counter === 'number') {
    return `Counter ${counter}`;
  }
  const id = counter.counter_id ?? counter.id ?? '';
  if (counter.label) {
    return `${counter.label} (${id})`;
  }
  return `Counter ${id}`;
}

export function formatTokenNumber(tokenOrNumber) {
  const num = typeof tokenOrNumber === 'object' ? tokenOrNumber?.number : tokenOrNumber;
  if (typeof num !== 'number' || Number.isNaN(num)) return 'T-000';
  return `T-${String(num).padStart(3, '0')}`;
}

export function maskEmail(email) {
  if (!email || typeof email !== 'string') return '***';
  const [local, domain] = email.split('@');
  if (!domain) return `${email.charAt(0)}***`;
  return `${local.charAt(0)}***@${domain}`;
}

export function getOrdinal(n) {
  if (typeof n !== 'number' || Number.isNaN(n)) return '—';
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

export function formatExpectedTurn(etaMinutes) {
  const mins = typeof etaMinutes === 'number' ? etaMinutes : 0;
  const target = new Date(Date.now() + mins * 60 * 1000);
  return target.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatMinutesSince(isoString) {
  if (!isoString) return '0 min';
  const ts = Date.parse(isoString);
  if (Number.isNaN(ts)) return '0 min';
  const diffMins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  return `${diffMins} min`;
}

export function formatEstimatedWait(tokenOrWait) {
  if (tokenOrWait == null) return '< 1 min';
  const waitSecs = tokenOrWait.estimated_wait_seconds;
  const waitMins = tokenOrWait.estimated_wait_minutes ?? tokenOrWait.eta_minutes;
  const position = tokenOrWait.position;

  if (position === 1) return '< 1 min';
  if (typeof waitSecs === 'number' && Number.isFinite(waitSecs)) {
    if (waitSecs < 60) return '< 1 min';
    return `~${Math.ceil(waitSecs / 60)} min`;
  }
  const mins = typeof waitMins === 'number' && Number.isFinite(waitMins) ? waitMins : 0;
  return mins <= 0 ? '< 1 min' : `~${mins} min`;
}
