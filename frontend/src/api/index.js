import { USE_MOCKS } from '../config';
import authMocks from '../mocks/auth.json';
import { requestOtp as realRequestOtp, verifyOtp as realVerifyOtp } from './auth';
import {
  mockCallNext,
  mockCompleteToken,
  mockGetCounters,
  mockGetMyToken,
  mockGetOrgs,
  mockGetServices,
  mockJoinQueue,
  mockLeaveQueue,
  mockSkipToken,
} from './mockQueueStore';
import {
  closeAllRealtime,
  setRealtimeResyncHandler,
  subscribeConnectionStatus,
  subscribeEvents,
  subscribeQueue,
} from './realtime';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const API_BASE_URL = (import.meta.env?.VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '');

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeError(err) {
  if (err && typeof err === 'object' && 'error' in err && 'code' in err) {
    return err;
  }
  return {
    error: err?.message || 'Request failed',
    code: err?.code || 'REQUEST_FAILED',
  };
}

function getAuthHeaders() {
  let token = null;
  try {
    token = sessionStorage.getItem('queuesmart_tab_token') || localStorage.getItem('queuesmart_token');
  } catch {
    token = null;
  }
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
      ...(options.headers || {}),
    },
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw {
      error: data?.error || `Request failed (${response.status}).`,
      code: data?.code || 'REQUEST_FAILED',
    };
  }

  return data;
}

export async function requestOtp(email) {
  const trimmedEmail = String(email || '').trim();

  if (USE_MOCKS) {
    await delay(250);
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      throw { ...authMocks.invalidEmailError };
    }
    return { ...authMocks.requestOtpSuccess };
  }

  try {
    return await realRequestOtp(trimmedEmail);
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function verifyOtp(email, otp) {
  const trimmedEmail = String(email || '').trim();
  const trimmedOtp = String(otp || '').trim();

  if (USE_MOCKS) {
    await delay(300);
    if (trimmedOtp !== authMocks.validOtp) {
      throw { ...authMocks.invalidOtpError };
    }
    const isStaff = trimmedEmail.toLowerCase().includes('staff');
    const template = isStaff ? authMocks.staffAuthResponse : authMocks.userAuthResponse;

    return {
      token: template.token,
      user: {
        email: trimmedEmail,
        role: template.user.role,
        strikes: template.user.strikes,
      },
    };
  }

  try {
    return await realVerifyOtp(trimmedEmail, trimmedOtp);
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function getOrgs() {
  if (USE_MOCKS) {
    await delay(180);
    return mockGetOrgs();
  }
  return apiRequest('/api/orgs');
}

export async function getServices(orgId) {
  if (USE_MOCKS) {
    await delay(180);
    return mockGetServices(orgId);
  }
  return apiRequest(`/api/orgs/${encodeURIComponent(orgId)}/services`);
}

export async function joinQueue({ org_id, service, lat = 0, lng = 0, qr_token = '' }) {
  if (USE_MOCKS) {
    await delay(250);
    return mockJoinQueue({ org_id, service, lat, lng, qr_token });
  }
  return apiRequest('/api/queue/join', {
    method: 'POST',
    body: JSON.stringify({ org_id, service, lat, lng, qr_token }),
  });
}

export async function getMyToken() {
  if (USE_MOCKS) {
    await delay(150);
    return mockGetMyToken();
  }
  return apiRequest('/api/queue/me');
}

export async function leaveQueue() {
  if (USE_MOCKS) {
    await delay(200);
    return mockLeaveQueue();
  }
  return apiRequest('/api/queue/leave', { method: 'POST' });
}

export async function callNext(counterId, orgIdHint) {
  if (USE_MOCKS) {
    await delay(200);
    return mockCallNext(counterId, orgIdHint);
  }
  return apiRequest(`/api/counter/${encodeURIComponent(counterId)}/call-next`, {
    method: 'POST',
  });
}

export async function skipToken(counterId, orgIdHint) {
  if (USE_MOCKS) {
    await delay(180);
    return mockSkipToken(counterId, orgIdHint);
  }
  return apiRequest(`/api/counter/${encodeURIComponent(counterId)}/skip`, {
    method: 'POST',
  });
}

export async function completeToken(counterId, orgIdHint) {
  if (USE_MOCKS) {
    await delay(180);
    return mockCompleteToken(counterId, orgIdHint);
  }
  return apiRequest(`/api/counter/${encodeURIComponent(counterId)}/complete`, {
    method: 'POST',
  });
}

// TEMP: mock-only helper for Phase 2/3 counter selection; remove/replace when backend counter endpoint is added.
export async function getCounters(orgId) {
  if (USE_MOCKS) {
    await delay(150);
    return mockGetCounters(orgId);
  }
  return apiRequest(`/api/orgs/${encodeURIComponent(orgId)}/counters`);
}

setRealtimeResyncHandler(async (orgId) => {
  const [myToken, services] = await Promise.all([
    getMyToken().catch(() => null),
    getServices(orgId).catch(() => null),
  ]);
  return { myToken, services };
});

export {
  closeAllRealtime,
  subscribeConnectionStatus,
  subscribeEvents,
  subscribeQueue,
};
