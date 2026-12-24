import { USE_MOCKS } from '../config';
import authMocks from '../mocks/auth.json';
import { handleUnauthorized, request } from './http';
import {
  mockCallNext,
  mockCompleteToken,
  mockGetCounters,
  mockGetMyToken,
  mockGetOrgQr,
  mockGetOrgStats,
  mockGetOrgs,
  mockGetServices,
  mockJoinQueue,
  mockLeaveQueue,
  mockSkipToken,
} from './mockQueueStore';
import { getMockServiceTokens } from './mockQueueStore';
import {
  closeAllRealtime,
  setRealtimeResyncHandler,
  subscribeConnectionStatus,
  subscribeEvents,
  subscribeQueue,
} from './realtime';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertMockSessionValid() {
  try {
    const tabToken = sessionStorage.getItem('queuesmart_tab_token');
    const lsToken = localStorage.getItem('queuesmart_token');
    const hasUser = Boolean(
      sessionStorage.getItem('queuesmart_tab_user') || localStorage.getItem('queuesmart_user')
    );
    const token = tabToken || lsToken;
    if ((token && !token.startsWith('mock-jwt-')) || (hasUser && !token)) {
      handleUnauthorized();
      throw { error: 'Session expired. Please sign in again.', code: 'SESSION_EXPIRED' };
    }
  } catch (err) {
    if (err?.code === 'SESSION_EXPIRED') throw err;
  }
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

  return request('/api/auth/request-otp', {
    method: 'POST',
    body: JSON.stringify({ email: trimmedEmail }),
  });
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

  return request('/api/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify({ email: trimmedEmail, otp: trimmedOtp }),
  });
}

// TEMP: real call lands when backend orgs endpoint is swapped in
export async function getOrgs() {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(180);
    return mockGetOrgs();
  }
  return request('/api/orgs');
}

// TEMP: real call lands when backend org services endpoint is swapped in
export async function getServices(orgId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(180);
    return mockGetServices(orgId);
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/services`);
}

// TEMP: real call lands when backend queue join endpoint is swapped in
export async function joinQueue({ org_id, service, lat = 0, lng = 0, qr_token = '' }) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(250);
    return mockJoinQueue({ org_id, service, lat, lng, qr_token });
  }
  return request('/api/queue/join', {
    method: 'POST',
    body: JSON.stringify({ org_id, service, lat, lng, qr_token }),
  });
}

// TEMP: real call lands when backend queue me endpoint is swapped in
export async function getMyToken() {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetMyToken();
  }
  return request('/api/queue/me');
}

// TEMP: real call lands when backend queue leave endpoint is swapped in
export async function leaveQueue() {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(200);
    return mockLeaveQueue();
  }
  return request('/api/queue/leave', { method: 'POST' });
}

// TEMP: real call lands when backend counter call-next endpoint is swapped in
export async function callNext(counterId, orgIdHint) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(200);
    return mockCallNext(counterId, orgIdHint);
  }
  return request(`/api/counter/${encodeURIComponent(counterId)}/call-next`, {
    method: 'POST',
  });
}

// TEMP: real call lands when backend counter skip endpoint is swapped in
export async function skipToken(counterId, orgIdHint) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(180);
    return mockSkipToken(counterId, orgIdHint);
  }
  return request(`/api/counter/${encodeURIComponent(counterId)}/skip`, {
    method: 'POST',
  });
}

// TEMP: real call lands when backend counter complete endpoint is swapped in
export async function completeToken(counterId, orgIdHint) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(180);
    return mockCompleteToken(counterId, orgIdHint);
  }
  return request(`/api/counter/${encodeURIComponent(counterId)}/complete`, {
    method: 'POST',
  });
}

// TEMP: real call lands when backend counters endpoint is swapped in
export async function getCounters(orgId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetCounters(orgId);
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/counters`);
}

// TEMP: real call lands when backend org QR endpoint is swapped in
export async function getOrgQr(orgId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetOrgQr(orgId);
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/qr`);
}

export async function getOrgStats(orgId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(180);
    return mockGetOrgStats(orgId);
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/stats`);
}

export async function getOrgQueue(orgId, service) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(120);
    return getMockServiceTokens(orgId, service);
  }
  const query = service ? `?service=${encodeURIComponent(service)}` : '';
  return request(`/api/orgs/${encodeURIComponent(orgId)}/queue${query}`);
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
