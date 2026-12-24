import { REALTIME } from '../config';
import { handleUnauthorized } from './http';
import { getMockServiceTokens, subscribeMockOrgEvents } from './mockQueueStore';

const connectionsByOrg = new Map();
let resyncHandler = null;
let visibilityRegistered = false;

export function setRealtimeResyncHandler(handler) {
  resyncHandler = handler;
}

function getStoredToken() {
  try {
    return (
      sessionStorage.getItem('queuesmart_tab_token') ||
      localStorage.getItem('queuesmart_token') ||
      null
    );
  } catch {
    return null;
  }
}

function buildWsUrl(orgId, token) {
  const base = (import.meta.env?.VITE_WS_URL || 'ws://localhost:8000').replace(/\/$/, '');
  const path = `${base}/ws/${encodeURIComponent(orgId)}`;
  return token ? `${path}?token=${encodeURIComponent(token)}` : path;
}

function getReconnectDelayMs(attempt) {
  const exponential = Math.min(30000, 1000 * 2 ** attempt);
  const jitter = Math.round(Math.random() * 400);
  return Math.min(30000, exponential + jitter);
}

function getActiveSubscriberCount(entry) {
  return entry.queueSubscribers.size + entry.eventSubscribers.size;
}

function updateConnectionStatus(entry, nextStatus) {
  if (entry.status === nextStatus) return;
  entry.status = nextStatus;
  for (const cb of entry.statusSubscribers) {
    try {
      cb(nextStatus);
    } catch (err) {
      console.warn('[realtime] status listener error:', err);
    }
  }
}

async function triggerResync(entry) {
  if (!resyncHandler || entry.closedIntentionally) return;
  try {
    const resyncPayload = await resyncHandler(entry.orgId);
    if (resyncPayload && !entry.closedIntentionally) {
      const eventObj = {
        event: 'resync',
        org: entry.orgId,
        ...resyncPayload,
      };
      for (const cb of entry.eventSubscribers) {
        try {
          cb(eventObj);
        } catch (err) {
          console.warn('[realtime] event listener error during resync:', err);
        }
      }
    }
  } catch (err) {
    console.warn('[realtime] REST resync failed:', err);
  }
}

function dispatchRealtimePayload(entry, payload) {
  if (!payload || typeof payload !== 'object' || typeof payload.event !== 'string') {
    console.warn('[realtime] ignoring payload without valid event field:', payload);
    return;
  }

  switch (payload.event) {
    case 'hello': {
      entry.reconnectAttempts = 0;
      updateConnectionStatus(entry, 'live');
      if (entry.hasConnectedOnce || REALTIME === 'ws') {
        triggerResync(entry);
      }
      entry.hasConnectedOnce = true;
      for (const cb of entry.eventSubscribers) {
        cb(payload);
      }
      break;
    }

    case 'queue_update': {
      if (typeof payload.service !== 'string' || !Array.isArray(payload.tokens)) {
        console.warn('[realtime] ignoring malformed queue_update payload:', payload);
        return;
      }
      entry.lastTokensByService.set(payload.service, payload.tokens);
      for (const sub of entry.queueSubscribers) {
        if (sub.service === payload.service) {
          sub.callback(payload);
        }
      }
      for (const cb of entry.eventSubscribers) {
        cb(payload);
      }
      break;
    }

    case 'your_turn_soon':
    case 'called':
    case 'skipped': {
      if (!payload.token_id) {
        console.warn('[realtime] ignoring token event missing token_id:', payload);
        return;
      }
      for (const cb of entry.eventSubscribers) {
        cb(payload);
      }
      break;
    }

    default: {
      console.warn('[realtime] ignoring unknown event:', payload.event);
    }
  }
}

function scheduleReconnect(entry) {
  if (entry.closedIntentionally || getActiveSubscriberCount(entry) === 0) {
    return;
  }
  if (entry.reconnectTimer) return;

  const delayMs = getReconnectDelayMs(entry.reconnectAttempts);
  entry.reconnectAttempts += 1;
  updateConnectionStatus(entry, 'reconnecting');

  entry.reconnectTimer = setTimeout(() => {
    entry.reconnectTimer = null;
    if (!entry.closedIntentionally && getActiveSubscriberCount(entry) > 0) {
      connectWs(entry);
    }
  }, delayMs);
}

function connectWs(entry) {
  if (entry.closedIntentionally || getActiveSubscriberCount(entry) === 0) return;
  if (
    entry.socket &&
    (entry.socket.readyState === WebSocket.OPEN ||
      entry.socket.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  const token = getStoredToken();
  if (!token) {
    updateConnectionStatus(entry, 'offline');
    return;
  }

  const url = buildWsUrl(entry.orgId, token);
  let socket;
  try {
    socket = new WebSocket(url);
  } catch (err) {
    console.warn('[realtime] WebSocket creation failed:', err);
    scheduleReconnect(entry);
    return;
  }

  entry.socket = socket;
  if (!entry.hasConnectedOnce) {
    updateConnectionStatus(entry, 'reconnecting');
  }

  socket.onmessage = (messageEvent) => {
    let parsed;
    try {
      parsed = JSON.parse(messageEvent.data);
    } catch {
      console.warn('[realtime] ignoring malformed JSON frame:', messageEvent.data);
      return;
    }
    dispatchRealtimePayload(entry, parsed);
  };

  socket.onerror = () => {
    console.warn(`[realtime] WebSocket error for org ${entry.orgId}`);
  };

  socket.onclose = (closeEvent) => {
    if (entry.socket === socket) {
      entry.socket = null;
    }
    if (closeEvent?.code === 4401) {
      updateConnectionStatus(entry, 'offline');
      handleUnauthorized();
      return;
    }
    if (entry.closedIntentionally || getActiveSubscriberCount(entry) === 0) {
      updateConnectionStatus(entry, 'offline');
      return;
    }
    scheduleReconnect(entry);
  };
}

function startTransport(entry) {
  entry.closedIntentionally = false;
  if (REALTIME === 'ws') {
    connectWs(entry);
    return;
  }

  if (!entry.mockUnsubscribe) {
    entry.mockUnsubscribe = subscribeMockOrgEvents(entry.orgId, (payload) => {
      dispatchRealtimePayload(entry, payload);
    });
  }
}

function teardownEntry(entry) {
  entry.closedIntentionally = true;
  if (entry.reconnectTimer) {
    clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = null;
  }
  if (entry.socket) {
    try {
      entry.socket.close(1000, 'Subscriber closed');
    } catch {
      // Ignore close errors
    }
    entry.socket = null;
  }
  if (entry.mockUnsubscribe) {
    entry.mockUnsubscribe();
    entry.mockUnsubscribe = null;
  }
  updateConnectionStatus(entry, 'offline');
  if (entry.statusSubscribers.size === 0) {
    connectionsByOrg.delete(entry.orgId);
  }
}

function ensureVisibilityListener() {
  if (visibilityRegistered || typeof document === 'undefined') return;
  visibilityRegistered = true;

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    for (const entry of connectionsByOrg.values()) {
      if (entry.closedIntentionally || getActiveSubscriberCount(entry) === 0) continue;
      if (
        REALTIME === 'ws' &&
        (!entry.socket || entry.socket.readyState === WebSocket.CLOSED)
      ) {
        if (entry.reconnectTimer) {
          clearTimeout(entry.reconnectTimer);
          entry.reconnectTimer = null;
        }
        entry.reconnectAttempts = 0;
        connectWs(entry);
      } else {
        triggerResync(entry);
      }
    }
  });
}

function getOrCreateEntry(orgId) {
  ensureVisibilityListener();
  let entry = connectionsByOrg.get(orgId);
  if (!entry) {
    entry = {
      orgId,
      queueSubscribers: new Set(),
      eventSubscribers: new Set(),
      statusSubscribers: new Set(),
      socket: null,
      mockUnsubscribe: null,
      status: 'offline',
      reconnectAttempts: 0,
      reconnectTimer: null,
      hasConnectedOnce: false,
      closedIntentionally: false,
      lastTokensByService: new Map(),
    };
    connectionsByOrg.set(orgId, entry);
  }
  return entry;
}

function cleanupIfUnused(entry) {
  if (getActiveSubscriberCount(entry) === 0) {
    teardownEntry(entry);
  }
}

export function subscribeQueue(orgId, service, callback) {
  if (!orgId || !service || typeof callback !== 'function') {
    return () => {};
  }

  const entry = getOrCreateEntry(orgId);
  const sub = { service, callback };
  entry.queueSubscribers.add(sub);

  if (entry.lastTokensByService.has(service)) {
    callback({
      event: 'queue_update',
      service,
      tokens: entry.lastTokensByService.get(service),
    });
  } else if (REALTIME === 'mock') {
    const initialTokens = getMockServiceTokens(orgId, service);
    entry.lastTokensByService.set(service, initialTokens);
    callback({
      event: 'queue_update',
      service,
      tokens: initialTokens,
    });
  }

  startTransport(entry);

  return () => {
    entry.queueSubscribers.delete(sub);
    cleanupIfUnused(entry);
  };
}

export function subscribeEvents(orgId, callback) {
  if (!orgId || typeof callback !== 'function') {
    return () => {};
  }

  const entry = getOrCreateEntry(orgId);
  entry.eventSubscribers.add(callback);
  startTransport(entry);

  return () => {
    entry.eventSubscribers.delete(callback);
    cleanupIfUnused(entry);
  };
}

export function subscribeConnectionStatus(orgId, callback) {
  if (!orgId || typeof callback !== 'function') {
    return () => {};
  }

  const entry = getOrCreateEntry(orgId);
  entry.statusSubscribers.add(callback);
  callback(entry.status);

  return () => {
    entry.statusSubscribers.delete(callback);
    if (getActiveSubscriberCount(entry) === 0 && entry.statusSubscribers.size === 0) {
      connectionsByOrg.delete(entry.orgId);
    }
  };
}

export function closeAllRealtime() {
  for (const entry of Array.from(connectionsByOrg.values())) {
    entry.queueSubscribers.clear();
    entry.eventSubscribers.clear();
    teardownEntry(entry);
    entry.statusSubscribers.clear();
    connectionsByOrg.delete(entry.orgId);
  }
}

export function getRealtimeDebugState() {
  const snapshot = {};
  for (const [orgId, entry] of connectionsByOrg.entries()) {
    snapshot[orgId] = {
      status: entry.status,
      subscribers: getActiveSubscriberCount(entry),
      hasSocket: Boolean(entry.socket),
      reconnectAttempts: entry.reconnectAttempts,
    };
  }
  return snapshot;
}
