// TEMP: in-memory + localStorage/BroadcastChannel fake queue store for Phase 2-5 mocks.
// Components must NEVER import this module directly; always go through src/api/index.js.
import seedData from '../mocks/queue.json';
import { haversineMeters } from '../utils/geo';

const STORAGE_KEY = 'queuesmart_mock_queue_v1';
const CHANNEL_NAME = 'queuesmart_mock_queue_sync';

const DEFAULT_SERVICE_SECONDS = {
  cash: 180,
  account: 240,
  loan: 360,
  kyc: 180,
};

const DEFAULT_SERVICE_NAMES = {
  cash: 'Cash Deposit & Withdrawal',
  account: 'Account Opening',
  loan: 'Loan Enquiry',
  kyc: 'KYC Verification',
};

function slugifyService(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';
}

function buildDefaultServicesForOrg(orgId) {
  const counters = seedData.counters?.[orgId] || [];
  const seen = new Set();
  const list = [];
  for (const c of counters) {
    if (!c.service || seen.has(c.service)) continue;
    seen.add(c.service);
    list.push({
      id: c.service,
      org_id: orgId,
      name: DEFAULT_SERVICE_NAMES[c.service] || c.service,
      prefix: null,
      avg_service_seconds: DEFAULT_SERVICE_SECONDS[c.service] || 180,
      active: true,
      created_at: new Date().toISOString(),
    });
  }
  return list;
}

const queueListeners = new Set();
const orgEventListeners = new Set();
let channel = null;
let lastKnownTokensById = new Map();

function getChannel() {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event) => {
      if (event?.data?.type === 'QUEUE_CHANGED') {
        emitUpdatesForChange(event.data.orgId, event.data.service);
      }
    };
  }
  return channel;
}

function cloneSeed() {
  const staffByOrg = {};
  const servicesByOrg = {};
  for (const org of seedData.orgs) {
    staffByOrg[org.id] = [
      {
        id: 'staff@queuesmart.dev',
        email: 'staff@queuesmart.dev',
        org_id: org.id,
        role: 'manager',
        active: true,
        added_at: new Date().toISOString(),
      },
    ];
    servicesByOrg[org.id] = buildDefaultServicesForOrg(org.id);
  }
  return JSON.parse(
    JSON.stringify({
      tokens: seedData.tokens,
      nextNumber: seedData.nextNumber,
      counters: seedData.counters,
      staffByOrg,
      servicesByOrg,
    })
  );
}

function recomputeQueue(tokens) {
  const groups = new Map();
  for (const token of tokens) {
    if (token.status === 'waiting') {
      const key = `${token.org_id}::${token.service}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(token);
    }
  }

  const waitingMeta = new Map();
  for (const list of groups.values()) {
    list.sort((a, b) => a.number - b.number);
    list.forEach((tok, idx) => {
      const peopleAhead = idx;
      waitingMeta.set(tok.id, {
        position: idx + 1,
        eta_minutes: peopleAhead * 3,
      });
    });
  }

  return tokens.map((tok) => {
    if (tok.status === 'waiting') {
      const meta = waitingMeta.get(tok.id);
      return {
        ...tok,
        position: meta.position,
        eta_minutes: meta.eta_minutes,
      };
    }
    if (tok.status === 'called' || tok.status === 'serving') {
      return {
        ...tok,
        position: 0,
        eta_minutes: 0,
      };
    }
    return {
      ...tok,
      position: null,
      eta_minutes: 0,
    };
  });
}

function readState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.tokens) && typeof parsed.nextNumber === 'number') {
        const normalized = recomputeQueue(parsed.tokens);
        if (lastKnownTokensById.size === 0) {
          normalized.forEach((t) => lastKnownTokensById.set(t.id, t));
        }
        return {
          tokens: normalized,
          nextNumber: parsed.nextNumber,
          counters: parsed.counters || JSON.parse(JSON.stringify(seedData.counters)),
          staffByOrg: parsed.staffByOrg || cloneSeed().staffByOrg,
          servicesByOrg: parsed.servicesByOrg || cloneSeed().servicesByOrg,
        };
      }
    }
  } catch {
    // Fall back to seed data if storage is unavailable or corrupted
  }
  const initial = cloneSeed();
  initial.tokens = recomputeQueue(initial.tokens);
  initial.tokens.forEach((t) => lastKnownTokensById.set(t.id, t));
  writeState(initial, null, null, false);
  return initial;
}

function writeState(state, changedOrgId, changedService, broadcast = true) {
  const defaults = cloneSeed();
  const normalized = {
    tokens: recomputeQueue(state.tokens),
    nextNumber: state.nextNumber,
    counters: state.counters || JSON.parse(JSON.stringify(seedData.counters)),
    staffByOrg: state.staffByOrg || defaults.staffByOrg,
    servicesByOrg: state.servicesByOrg || defaults.servicesByOrg,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota issues
  }
  if (broadcast) {
    emitUpdatesForChange(changedOrgId, changedService);
    const ch = getChannel();
    if (ch) {
      ch.postMessage({
        type: 'QUEUE_CHANGED',
        orgId: changedOrgId,
        service: changedService,
      });
    }
  }
  return normalized;
}

function isNearTurn(tok) {
  return (
    tok.status === 'waiting' &&
    ((typeof tok.position === 'number' && tok.position > 0 && tok.position <= 3) ||
      (typeof tok.eta_minutes === 'number' && tok.eta_minutes <= 10))
  );
}

function emitOrgEvent(orgId, payload) {
  for (const listener of orgEventListeners) {
    if (!orgId || listener.orgId === orgId) {
      listener.callback(payload);
    }
  }
}

function emitUpdatesForChange(changedOrgId, changedService) {
  const state = readState();
  const prevSnapshot = lastKnownTokensById;
  const nextSnapshot = new Map();
  state.tokens.forEach((t) => nextSnapshot.set(t.id, t));

  const servicesToEmit = new Set();
  for (const tok of state.tokens) {
    if (
      (!changedOrgId || tok.org_id === changedOrgId) &&
      (!changedService || tok.service === changedService)
    ) {
      servicesToEmit.add(`${tok.org_id}::${tok.service}`);
    }
  }
  if (changedOrgId && changedService) {
    servicesToEmit.add(`${changedOrgId}::${changedService}`);
  }

  for (const key of servicesToEmit) {
    const [orgId, service] = key.split('::');
    const scopedTokens = state.tokens.filter(
      (t) => t.org_id === orgId && t.service === service
    );
    const queuePayload = {
      event: 'queue_update',
      service,
      tokens: scopedTokens,
    };

    emitOrgEvent(orgId, queuePayload);

    for (const listener of queueListeners) {
      if (listener.orgId === orgId && listener.service === service) {
        listener.callback(queuePayload);
      }
    }
  }

  for (const tok of state.tokens) {
    if (changedOrgId && tok.org_id !== changedOrgId) continue;
    const prev = prevSnapshot.get(tok.id);
    if (!prev) {
      if (isNearTurn(tok)) {
        emitOrgEvent(tok.org_id, {
          event: 'your_turn_soon',
          token_id: tok.id,
          eta_minutes: tok.eta_minutes,
        });
      }
      continue;
    }

    if (prev.status !== 'called' && tok.status === 'called') {
      emitOrgEvent(tok.org_id, {
        event: 'called',
        token_id: tok.id,
        counter: tok.counter,
      });
    } else if (prev.status !== 'skipped' && tok.status === 'skipped') {
      emitOrgEvent(tok.org_id, {
        event: 'skipped',
        token_id: tok.id,
      });
    } else if (!isNearTurn(prev) && isNearTurn(tok)) {
      emitOrgEvent(tok.org_id, {
        event: 'your_turn_soon',
        token_id: tok.id,
        eta_minutes: tok.eta_minutes,
      });
    }
  }

  lastKnownTokensById = nextSnapshot;
}

if (typeof window !== 'undefined') {
  getChannel();
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      emitUpdatesForChange(null, null);
    }
  });
}

function getCurrentUserEmail() {
  try {
    const tabUser = sessionStorage.getItem('queuesmart_tab_user');
    if (tabUser) {
      const parsed = JSON.parse(tabUser);
      if (parsed?.email) return parsed.email;
    }
    const rawUser = localStorage.getItem('queuesmart_user');
    if (rawUser) {
      const parsed = JSON.parse(rawUser);
      if (parsed?.email) return parsed.email;
    }
  } catch {
    // Ignore storage read errors
  }
  return 'user@example.com';
}

function isActiveStatus(status) {
  return status === 'waiting' || status === 'called' || status === 'serving';
}

export function mockGetOrgs() {
  return seedData.orgs.map((org) => ({ ...org }));
}

function getActiveServicesForOrg(state, orgId) {
  const persisted = (state.servicesByOrg?.[orgId] || []).filter((s) => s.active !== false);
  const counters = (state.counters?.[orgId] || []).filter((c) => c.status !== 'closed');
  const byId = new Map(persisted.map((s) => [s.id, s]));
  for (const c of counters) {
    if (c.service && !byId.has(c.service)) {
      byId.set(c.service, {
        id: c.service,
        org_id: orgId,
        name: DEFAULT_SERVICE_NAMES[c.service] || c.service,
        prefix: null,
        avg_service_seconds: DEFAULT_SERVICE_SECONDS[c.service] || 180,
        active: true,
        created_at: new Date().toISOString(),
      });
    }
  }
  return Array.from(byId.values());
}

export function mockGetServices(orgId) {
  const orgExists = seedData.orgs.some((o) => o.id === orgId);
  if (!orgExists) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const state = readState();
  return getActiveServicesForOrg(state, orgId).map((svc) => {
    const waitingCount = state.tokens.filter(
      (t) => t.org_id === orgId && t.service === svc.id && t.status === 'waiting'
    ).length;
    const avgSec = svc.avg_service_seconds || 180;
    return {
      service: svc.id,
      waiting: waitingCount,
      eta_minutes: waitingCount > 0 ? Math.ceil((waitingCount * avgSec) / 60) : 0,
    };
  });
}

export function mockGetServiceCatalog(orgId) {
  const orgExists = seedData.orgs.some((o) => o.id === orgId);
  if (!orgExists) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const state = readState();
  const orgCounters = (state.counters?.[orgId] || []).filter((c) => c.status !== 'closed');
  return getActiveServicesForOrg(state, orgId).map((svc) => ({
    ...svc,
    active_counters: orgCounters.filter((c) => c.service === svc.id).length,
    waiting: state.tokens.filter(
      (t) => t.org_id === orgId && t.service === svc.id && t.status === 'waiting'
    ).length,
  }));
}

export function mockCreateService(orgId, { name, prefix, code, avg_service_seconds } = {}) {
  const orgExists = seedData.orgs.some((o) => o.id === orgId);
  if (!orgExists) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const cleanName = String(name || '').trim();
  if (!cleanName || !/[a-zA-Z0-9]/.test(cleanName)) {
    throw { error: 'Service name must not be empty.', code: 'INVALID_SERVICE' };
  }
  const serviceId = slugifyService(cleanName);
  const rawPrefix = String(prefix || code || '').trim();
  const cleanPrefix = rawPrefix ? rawPrefix.toUpperCase() : null;
  if (cleanPrefix && !/^[A-Z0-9_-]{1,12}$/.test(cleanPrefix)) {
    throw {
      error: 'Token prefix must be 1-12 letters, numbers, hyphens, or underscores.',
      code: 'INVALID_SERVICE',
    };
  }
  const resolvedAvg =
    avg_service_seconds == null ? 180 : Math.round(Number(avg_service_seconds));
  if (!Number.isFinite(resolvedAvg) || resolvedAvg < 15 || resolvedAvg > 3600) {
    throw { error: 'Average service time must be between 15 and 3600 seconds.', code: 'INVALID_SERVICE' };
  }

  const state = readState();
  const activeServices = getActiveServicesForOrg(state, orgId);
  if (
    activeServices.some(
      (s) =>
        s.id === serviceId ||
        String(s.name || '').trim().toLowerCase() === cleanName.toLowerCase() ||
        (cleanPrefix && String(s.prefix || '').toUpperCase() === cleanPrefix)
    )
  ) {
    throw { error: `Service '${cleanName}' already exists for this branch.`, code: 'SERVICE_EXISTS' };
  }

  const entry = {
    id: serviceId,
    org_id: orgId,
    name: cleanName,
    prefix: cleanPrefix,
    avg_service_seconds: resolvedAvg,
    active: true,
    created_at: new Date().toISOString(),
  };
  const existingList = state.servicesByOrg?.[orgId] || [];
  const nextList = existingList.some((s) => s.id === serviceId)
    ? existingList.map((s) => (s.id === serviceId ? entry : s))
    : [...existingList, entry];
  writeState(
    { ...state, servicesByOrg: { ...state.servicesByOrg, [orgId]: nextList } },
    orgId,
    serviceId
  );
  return { ...entry, active_counters: 0, waiting: 0 };
}

export function mockDeleteService(orgId, serviceId) {
  const orgExists = seedData.orgs.some((o) => o.id === orgId);
  if (!orgExists) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const state = readState();
  const key = slugifyService(serviceId);
  const activeServices = getActiveServicesForOrg(state, orgId);
  const target = activeServices.find((s) => s.id === serviceId || s.id === key);
  if (!target) {
    throw { error: 'Service not found.', code: 'SERVICE_NOT_FOUND' };
  }
  const orgCounters = (state.counters?.[orgId] || []).filter((c) => c.status !== 'closed');
  if (orgCounters.some((c) => c.service === target.id)) {
    throw {
      error: `Drop active counters for '${target.name}' before removing the service.`,
      code: 'SERVICE_IN_USE',
    };
  }
  const hasWaiting = state.tokens.some(
    (t) => t.org_id === orgId && t.service === target.id && isActiveStatus(t.status)
  );
  if (hasWaiting) {
    throw {
      error: `Complete or skip active tokens for '${target.name}' before removing it.`,
      code: 'SERVICE_IN_USE',
    };
  }
  const existingList = state.servicesByOrg?.[orgId] || [];
  const nextList = existingList.some((s) => s.id === target.id)
    ? existingList.map((s) => (s.id === target.id ? { ...s, active: false } : s))
    : [...existingList, { ...target, active: false }];
  writeState(
    { ...state, servicesByOrg: { ...state.servicesByOrg, [orgId]: nextList } },
    orgId,
    target.id
  );
  return { ok: true };
}

export function mockJoinQueue({ org_id, service, lat, lng, qr_token }) {
  const org = seedData.orgs.find((o) => o.id === org_id);
  if (!org) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const state = readState();
  const orgCounters = (state.counters?.[org_id] || []).filter((c) => c.status !== 'closed');
  const offered = orgCounters.some((c) => c.service === service);
  if (!offered) {
    throw { error: 'Service not found', code: 'SERVICE_NOT_FOUND' };
  }

  const userEmail = getCurrentUserEmail();

  const existingActive = state.tokens.find(
    (t) => t.user_email === userEmail && isActiveStatus(t.status)
  );
  if (existingActive) {
    throw { error: 'You are already in a queue', code: 'ALREADY_IN_QUEUE' };
  }

  // TEMP: mock geofence check using org radius_m (authoritative check moves to backend Phase 4)
  const hasCoords =
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng);
  let presence = 'unverified';
  if (hasCoords) {
    const distanceMeters = haversineMeters(lat, lng, org.lat, org.lng);
    if (distanceMeters > 300) {
      throw { error: 'Outside branch radius', code: 'OUT_OF_RANGE' };
    }
    if (distanceMeters <= 25) {
      presence = 'verified';
    }
  }

  if (!mockQrEnabled) {
    throw { error: 'Entrance QR check-in is temporarily paused by the branch manager.', code: 'QR_PAUSED' };
  }
  if (!String(qr_token).includes('.') || qr_token === 'bad.qr') {
    throw { error: 'Invalid QR', code: 'QR_INVALID' };
  }

  const number = state.nextNumber;
  const newToken = {
    id: `T-${String(number).padStart(3, '0')}`,
    user_email: userEmail,
    org_id,
    service,
    number,
    status: 'waiting',
    presence,
    position: 1,
    eta_minutes: 0,
    counter: null,
    joined_at: new Date().toISOString(),
  };

  const nextState = writeState(
    {
      tokens: [...state.tokens, newToken],
      nextNumber: number + 1,
    },
    org_id,
    service
  );

  return nextState.tokens.find((t) => t.id === newToken.id);
}

export function mockGetMyToken() {
  const userEmail = getCurrentUserEmail();
  const state = readState();
  const active = state.tokens.find(
    (t) => t.user_email === userEmail && isActiveStatus(t.status)
  );
  if (active) return { ...active };
  return null;
}

export function mockLeaveQueue() {
  const userEmail = getCurrentUserEmail();
  const state = readState();
  const active = state.tokens.find(
    (t) => t.user_email === userEmail && isActiveStatus(t.status)
  );
  if (!active) {
    throw { error: 'No active token found', code: 'NOT_IN_QUEUE' };
  }

  const updatedTokens = state.tokens.map((t) =>
    t.id === active.id ? { ...t, status: 'done', position: null, eta_minutes: 0 } : t
  );
  writeState({ ...state, tokens: updatedTokens }, active.org_id, active.service);
  return { ok: true };
}

function resolveCounter(counterId) {
  const state = readState();
  for (const [orgId, list] of Object.entries(state.counters || {})) {
    const found = list.find((c) => String(c.id) === String(counterId));
    if (found) {
      return { orgId, counter: found };
    }
  }
  return null;
}

function findCounterInOrg(orgId, counterId) {
  const state = readState();
  const list = state.counters?.[orgId] || [];
  return list.find((c) => String(c.id) === String(counterId)) || null;
}

export function mockGetCounters(orgId) {
  const state = readState();
  const list = state.counters?.[orgId] || [];
  return list
    .filter((c) => c.status !== 'closed')
    .map((c) => {
      const activeToken = state.tokens.find(
        (t) =>
          t.org_id === orgId &&
          String(t.counter) === String(c.id) &&
          (t.status === 'called' || t.status === 'serving')
      );
      return {
        id: String(c.id),
        service: c.service,
        status: activeToken ? 'busy' : 'idle',
        ...(c.label ? { label: c.label } : {}),
      };
    });
}

export function mockCallNext(counterId, orgIdHint = 'o1') {
  const counter =
    findCounterInOrg(orgIdHint, counterId) || resolveCounter(counterId)?.counter;
  const orgId = findCounterInOrg(orgIdHint, counterId)
    ? orgIdHint
    : resolveCounter(counterId)?.orgId;

  if (!counter || !orgId) {
    throw { error: 'Counter not found', code: 'COUNTER_NOT_FOUND' };
  }

  if (counter.status === 'closed') {
    throw { error: `Counter ${counter.id} is closed`, code: 'COUNTER_CLOSED' };
  }

  const state = readState();
  const busy = state.tokens.find(
    (t) =>
      t.org_id === orgId &&
      Number(t.counter) === counter.id &&
      (t.status === 'called' || t.status === 'serving')
  );
  if (busy) {
    throw {
      error: `Counter ${counter.id} is already serving ${busy.id}`,
      code: 'COUNTER_BUSY',
    };
  }

  const waitingForService = state.tokens
    .filter(
      (t) => t.org_id === orgId && t.service === counter.service && t.status === 'waiting'
    )
    .sort((a, b) => a.number - b.number);

  if (waitingForService.length === 0) {
    throw { error: 'No customers waiting in this queue', code: 'QUEUE_EMPTY' };
  }

  const nextToken = waitingForService[0];
  const updatedTokens = state.tokens.map((t) =>
    t.id === nextToken.id
      ? { ...t, status: 'called', counter: String(counter.id), position: 0, eta_minutes: 0 }
      : t
  );

  const nextState = writeState({ ...state, tokens: updatedTokens }, orgId, counter.service);
  return { ...nextState.tokens.find((t) => t.id === nextToken.id) };
}

function transitionActiveCounterToken(counterId, nextStatus, orgIdHint = 'o1') {
  const counter =
    findCounterInOrg(orgIdHint, counterId) || resolveCounter(counterId)?.counter;
  const orgId = findCounterInOrg(orgIdHint, counterId)
    ? orgIdHint
    : resolveCounter(counterId)?.orgId;

  if (!counter || !orgId) {
    throw { error: 'Counter not found', code: 'COUNTER_NOT_FOUND' };
  }

  const state = readState();
  const active = state.tokens.find(
    (t) =>
      t.org_id === orgId &&
      Number(t.counter) === counter.id &&
      (t.status === 'called' || t.status === 'serving')
  );
  if (!active) {
    throw { error: `No active token at Counter ${counter.id}`, code: 'NO_TOKEN_AT_COUNTER' };
  }

  if (nextStatus === 'skipped' && active.status !== 'called') {
    throw {
      error: 'Skip is only allowed while token status is called',
      code: 'INVALID_TRANSITION',
    };
  }

  const updatedTokens = state.tokens.map((t) =>
    t.id === active.id ? { ...t, status: nextStatus, position: null, eta_minutes: 0 } : t
  );

  writeState({ ...state, tokens: updatedTokens }, orgId, counter.service);
  return { ok: true };
}

export function mockSkipToken(counterId, orgIdHint = 'o1') {
  return transitionActiveCounterToken(counterId, 'skipped', orgIdHint);
}

export function mockCompleteToken(counterId, orgIdHint = 'o1') {
  return transitionActiveCounterToken(counterId, 'done', orgIdHint);
}

let mockQrVersion = 1;
let mockQrEnabled = true;
const mockOrgs = seedData.orgs.map((o) => ({
  ...o,
  city: 'Mumbai',
  status: 'active',
  qr_enabled: true,
  qr_version: 1,
}));
const mockManagers = [
  {
    email: 'manager@queuesmart.dev',
    role: 'manager',
    org_id: seedData.orgs[0]?.id || 'o1',
    status: 'active',
    created_by: 'super@queuesmart.app',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    expires_at: null,
  },
];

function makeMockQrToken(orgId, src = 'manager') {
  const payload = btoa(
    JSON.stringify({
      v: 1,
      org: orgId,
      ver: mockQrVersion,
      iat: Math.floor(Date.now() / 1000),
      src,
      n: Math.random().toString(36).slice(2, 10),
    })
  )
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${payload}.mock_hmac_sig`;
}

export function mockGetManagerQr(orgId = seedData.orgs[0]?.id || 'o1') {
  return {
    qr_token: makeMockQrToken(orgId, 'manager'),
    expires_in: 30,
    rotates_every: 30,
    enabled: mockQrEnabled,
  };
}

export function mockPauseManagerQr() {
  mockQrEnabled = false;
  return { ok: true };
}

export function mockResumeManagerQr() {
  mockQrEnabled = true;
  return { ok: true };
}

export function mockRegenerateManagerQr(orgId = seedData.orgs[0]?.id || 'o1') {
  mockQrVersion += 1;
  return mockGetManagerQr(orgId);
}

export function mockGetCounterQr(counterId, orgId = seedData.orgs[0]?.id || 'o1') {
  return {
    qr_token: makeMockQrToken(orgId, `counter:${counterId}`),
    expires_in: 30,
    rotates_every: 30,
    enabled: mockQrEnabled,
  };
}

export function mockRecallToken(counterId, orgIdHint = 'o1') {
  const orgId = findOrgIdForCounter(counterId, orgIdHint);
  const state = readState();
  const active = state.tokens.find(
    (t) =>
      t.org_id === orgId &&
      String(t.counter) === String(counterId) &&
      (t.status === 'called' || t.status === 'serving')
  );
  if (!active) {
    throw { error: `No active token at Counter ${counterId}`, code: 'NO_TOKEN_AT_COUNTER' };
  }
  return { ok: true };
}

export function mockGetSuperAdminOrgs() {
  return [...mockOrgs];
}

export function mockCreateSuperAdminOrg({ org_id, name, city, lat, lng, type = 'bank', status = 'active' }) {
  const slug = slugifyService(org_id);
  if (mockOrgs.some((o) => o.id === slug)) {
    throw { error: `Organization '${slug}' already exists.`, code: 'ORG_EXISTS' };
  }
  const created = {
    id: slug,
    name: String(name || '').trim(),
    city: String(city || '').trim(),
    type,
    lat: Number(lat),
    lng: Number(lng),
    radius_m: 25,
    status,
    qr_enabled: true,
    qr_version: 1,
  };
  mockOrgs.push(created);
  return created;
}

export function mockPatchSuperAdminOrg(orgId, updates) {
  const idx = mockOrgs.findIndex((o) => o.id === orgId);
  if (idx === -1) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  mockOrgs[idx] = { ...mockOrgs[idx], ...updates };
  return mockOrgs[idx];
}

export function mockGetSuperAdminManagers() {
  return [...mockManagers];
}

export function mockAssignSuperAdminManager({ email, org_id }) {
  const clean = String(email || '').trim().toLowerCase();
  if (mockManagers.some((m) => m.email === clean)) {
    throw { error: `'${clean}' already exists.`, code: 'EMAIL_EXISTS' };
  }
  const entry = {
    email: clean,
    role: 'manager',
    org_id,
    status: 'active',
    created_by: 'super@queuesmart.app',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    expires_at: null,
  };
  mockManagers.push(entry);
  return entry;
}

export function mockRemoveSuperAdminManager(email) {
  const clean = String(email || '').trim().toLowerCase();
  const item = mockManagers.find((m) => m.email === clean);
  if (!item) {
    throw { error: 'Manager not found', code: 'MANAGER_NOT_FOUND' };
  }
  item.status = 'revoked';
  return { ok: true };
}

export function mockGetManagerCounters(orgId = seedData.orgs[0]?.id || 'o1') {
  const state = readState();
  const list = state.counters?.[orgId] || [];
  return list.map((c) => ({
    id: String(c.id),
    org_id: orgId,
    name: c.name || c.label || String(c.id),
    service: c.service,
    status: c.status === 'paused' ? 'paused' : 'active',
    busy: Boolean(
      state.tokens.find(
        (t) => t.org_id === orgId && String(t.counter) === String(c.id) && (t.status === 'called' || t.status === 'serving')
      )
    ),
  }));
}

export function mockUpdateCounter(orgId, counterId, updates) {
  const state = readState();
  const list = state.counters?.[orgId] || [];
  const idx = list.findIndex((c) => String(c.id) === String(counterId));
  if (idx === -1) {
    throw { error: 'Counter not found', code: 'COUNTER_NOT_FOUND' };
  }
  const updated = {
    ...list[idx],
    ...(updates.name !== undefined ? { name: updates.name, label: updates.name } : {}),
    ...(updates.service !== undefined ? { service: updates.service } : {}),
    ...(updates.status !== undefined ? { status: updates.status } : {}),
  };
  const nextList = list.map((c, i) => (i === idx ? updated : c));
  writeState({ ...state, counters: { ...state.counters, [orgId]: nextList } }, orgId, updated.service);
  return {
    id: String(updated.id),
    org_id: orgId,
    name: updated.name || updated.label || String(updated.id),
    service: updated.service,
    status: updated.status === 'paused' ? 'paused' : 'active',
    busy: false,
  };
}

// TEMP: computes dashboard stats from the in-memory fake queue
export function mockGetOrgStats(orgId) {
  const orgExists = seedData.orgs.some((o) => o.id === orgId);
  if (!orgExists) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }

  const state = readState();
  const orgTokens = state.tokens.filter((t) => t.org_id === orgId);
  const orgCounters = (state.counters?.[orgId] || []).filter((c) => c.status !== 'closed');
  const activeServices = getActiveServicesForOrg(state, orgId);
  const serviceMetaById = new Map(activeServices.map((s) => [s.id, s]));

  const waitingByService = {};
  for (const svc of activeServices) {
    waitingByService[svc.id] = orgTokens.filter(
      (t) => t.service === svc.id && t.status === 'waiting'
    ).length;
  }

  const doneTokens = orgTokens.filter((t) => t.status === 'done');
  const waitingTokens = orgTokens.filter((t) => t.status === 'waiting');

  const avgWaitMinutes =
    waitingTokens.length > 0
      ? Math.round(
          waitingTokens.reduce((sum, t) => sum + (Number(t.eta_minutes) || 0), 0) /
            waitingTokens.length
        )
      : 0;

  const per_service = activeServices.map((svc) => {
    const activeCnt = orgCounters.filter((c) => c.service === svc.id).length;
    const waitingCnt = waitingByService[svc.id] || 0;
    const avgSec = svc.avg_service_seconds || DEFAULT_SERVICE_SECONDS[svc.id] || 180;
    const estWaitSec =
      waitingCnt > 0 ? Math.ceil((waitingCnt * avgSec) / Math.max(1, activeCnt)) : 0;
    return {
      service: svc.id,
      waiting: waitingCnt,
      active_counters: activeCnt,
      avg_service_seconds: avgSec,
      estimated_wait_seconds: estWaitSec,
      estimated_wait_minutes: estWaitSec > 0 ? Math.ceil(estWaitSec / 60) : 0,
    };
  });

  const per_counter = orgCounters.map((c) => {
    const activeToken = orgTokens.find(
      (t) =>
        String(t.counter) === String(c.id) &&
        (t.status === 'called' || t.status === 'serving')
    );
    const servedByCounter = doneTokens.filter(
      (t) => String(t.counter) === String(c.id)
    ).length;
    const status =
      c.status === 'closed' ? 'closed' : activeToken ? 'busy' : 'idle';
    const avgSec =
      serviceMetaById.get(c.service)?.avg_service_seconds ||
      DEFAULT_SERVICE_SECONDS[c.service] ||
      180;

    return {
      counter_id: String(c.id),
      service: c.service,
      status,
      ...(c.label ? { label: c.label } : {}),
      waiting: waitingByService[c.service] || 0,
      served_today: servedByCounter,
      avg_service_seconds: avgSec,
    };
  });

  return {
    served_today: doneTokens.length,
    avg_wait_minutes: avgWaitMinutes,
    per_counter,
    per_service,
  };
}

export function mockCreateCounter(orgId, { service, counter_id, label } = {}) {
  const state = readState();
  const list = state.counters?.[orgId];
  if (!list) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const cleanId = counter_id ? String(counter_id).trim() : String(list.length + 1);
  if (list.some((c) => String(c.id) === cleanId)) {
    throw { error: `Counter '${cleanId}' already exists.`, code: 'COUNTER_EXISTS' };
  }
  const entry = {
    id: Number.isFinite(Number(cleanId)) ? Number(cleanId) : cleanId,
    service: service || 'cash',
    status: 'idle',
    ...(label ? { label } : {}),
  };
  const nextCounters = {
    ...state.counters,
    [orgId]: [...list, entry],
  };
  writeState({ ...state, counters: nextCounters }, orgId, entry.service);
  return { id: String(entry.id), service: entry.service, status: entry.status, ...(label ? { label } : {}) };
}

export function mockDropCounter(orgId, counterId) {
  const state = readState();
  const list = state.counters?.[orgId];
  if (!list) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const idx = list.findIndex((c) => String(c.id) === String(counterId));
  if (idx === -1) {
    throw { error: 'Counter not found', code: 'COUNTER_NOT_FOUND' };
  }
  const active = state.tokens.find(
    (t) =>
      t.org_id === orgId &&
      String(t.counter) === String(counterId) &&
      (t.status === 'called' || t.status === 'serving')
  );
  if (active) {
    throw { error: 'Counter is currently serving a token.', code: 'COUNTER_BUSY' };
  }
  const removed = list[idx];
  const nextCounters = {
    ...state.counters,
    [orgId]: list.filter((_, i) => i !== idx),
  };
  writeState({ ...state, counters: nextCounters }, orgId, removed.service);
  return { ok: true };
}

export function mockGetOrgStaff(orgId) {
  const orgExists = seedData.orgs.some((o) => o.id === orgId);
  if (!orgExists) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const state = readState();
  return (state.staffByOrg?.[orgId] || []).filter((m) => m.active !== false);
}

export function mockAddOrgStaff(orgId, { email, role = 'staff' } = {}) {
  const orgExists = seedData.orgs.some((o) => o.id === orgId);
  if (!orgExists) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const cleaned = String(email || '').trim().toLowerCase();
  if (!cleaned) {
    throw { error: 'Invalid email', code: 'INVALID_EMAIL' };
  }
  const state = readState();
  const list = state.staffByOrg?.[orgId] || [];
  const existing = list.find((m) => m.email === cleaned);
  if (existing && existing.active !== false) {
    throw { error: `'${cleaned}' is already an active staff member.`, code: 'STAFF_EXISTS' };
  }
  const member = {
    id: cleaned,
    email: cleaned,
    org_id: orgId,
    role: role === 'manager' ? 'manager' : 'staff',
    active: true,
    added_at: new Date().toISOString(),
  };
  const nextList = existing
    ? list.map((m) => (m.email === cleaned ? member : m))
    : [...list, member];
  writeState(
    { ...state, staffByOrg: { ...state.staffByOrg, [orgId]: nextList } },
    null,
    null,
    false
  );
  return member;
}

export function mockRemoveOrgStaff(orgId, emailOrId) {
  const orgExists = seedData.orgs.some((o) => o.id === orgId);
  if (!orgExists) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const key = String(emailOrId || '').trim().toLowerCase();
  const state = readState();
  const list = state.staffByOrg?.[orgId] || [];
  const active = list.filter((m) => m.active !== false);
  const target = active.find((m) => m.email === key || m.id === key);
  if (!target) {
    throw { error: 'Active staff member not found.', code: 'STAFF_NOT_FOUND' };
  }
  if (target.role === 'manager' && active.filter((m) => m.role === 'manager').length <= 1) {
    throw { error: 'Cannot remove the last remaining manager.', code: 'LAST_MANAGER' };
  }
  const nextList = list.map((m) => (m.email === target.email ? { ...m, active: false } : m));
  writeState(
    { ...state, staffByOrg: { ...state.staffByOrg, [orgId]: nextList } },
    null,
    null,
    false
  );
  return { ok: true };
}

export function mockGetOrgCheckInInfo(orgId) {
  const org = seedData.orgs.find((o) => o.id === orgId);
  if (!org) {
    throw { error: 'Organization not found', code: 'ORG_NOT_FOUND' };
  }
  const state = readState();
  const activeServices = new Map(
    getActiveServicesForOrg(state, orgId).map((s) => [s.id, s])
  );
  const stats = mockGetOrgStats(orgId);
  const byService = new Map();
  for (const row of stats.per_counter) {
    if (row.status === 'closed') continue;
    if (!byService.has(row.service)) {
      const svcMeta = activeServices.get(row.service);
      byService.set(row.service, {
        service: row.service,
        label: svcMeta?.name || DEFAULT_SERVICE_NAMES[row.service] || row.service,
        prefix: svcMeta?.prefix || null,
        waiting: row.waiting || 0,
        counters: [],
        estimated_wait_seconds: (row.waiting || 0) * (row.avg_service_seconds || 180),
        estimated_wait_minutes: Math.ceil(((row.waiting || 0) * (row.avg_service_seconds || 180)) / 60),
        avg_service_seconds: row.avg_service_seconds || 180,
      });
    }
    byService.get(row.service).counters.push({
      id: row.counter_id,
      label: row.label || null,
      status: row.status,
    });
  }
  return {
    org_id: org.id,
    name: org.name,
    type: org.type,
    lat: org.lat,
    lng: org.lng,
    radius_m: org.radius_m,
    services: Array.from(byService.values()),
  };
}

export function mockLookupBranchByQr({ qr_token }) {
  const trimmed = String(qr_token || '').trim();
  if (!trimmed || !trimmed.includes('.') || trimmed === 'bad.qr') {
    throw { error: 'Invalid entrance QR code.', code: 'QR_INVALID' };
  }
  if (!mockQrEnabled) {
    throw { error: 'Entrance QR check-in is temporarily paused by the branch manager.', code: 'QR_PAUSED' };
  }
  return {
    ...mockGetOrgCheckInInfo(seedData.orgs[0].id),
    qr_enabled: true,
    presence: 'verified',
  };
}

export function getMockServiceTokens(orgId, service) {
  const state = readState();
  return state.tokens.filter((t) => t.org_id === orgId && t.service === service);
}

export function subscribeMockOrgEvents(orgId, callback) {
  const entry = { orgId, callback };
  orgEventListeners.add(entry);

  callback({ event: 'hello', org: orgId });

  const state = readState();
  for (const service of seedData.serviceCatalog) {
    const scopedTokens = state.tokens.filter(
      (t) => t.org_id === orgId && t.service === service
    );
    callback({
      event: 'queue_update',
      service,
      tokens: scopedTokens,
    });
  }

  return () => {
    orgEventListeners.delete(entry);
  };
}

export function mockSubscribeQueue(orgId, service, callback) {
  const entry = { orgId, service, callback };
  queueListeners.add(entry);

  callback({
    event: 'queue_update',
    service,
    tokens: getMockServiceTokens(orgId, service),
  });

  return () => {
    queueListeners.delete(entry);
  };
}
