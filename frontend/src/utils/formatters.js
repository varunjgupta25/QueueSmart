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
};

export function getServiceLabel(service) {
  return SERVICE_METADATA[service]?.label || service;
}

export function getServiceCountersLabel(service) {
  return SERVICE_METADATA[service]?.countersLabel || '';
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
