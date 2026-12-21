import { USE_MOCKS } from '../config';
import authMocks from '../mocks/auth.json';
import { request } from './http';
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

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

export async function getOrgs() {
  if (USE_MOCKS) {
    await delay(180);
    return mockGetOrgs();
  }
  return request('/api/orgs');
}

export async function getServices(orgId) {
  if (USE_MOCKS) {
    await delay(180);
    return mockGetServices(orgId);
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/services`);
}

export async function joinQueue({ org_id, service, lat = 0, lng = 0, qr_token = '' }) {
  if (USE_MOCKS) {
    await delay(250);
    return mockJoinQueue({ org_id, service, lat, lng, qr_token });
  }
  return request('/api/queue/join', {
    method: 'POST',
    body: JSON.stringify({ org_id, service, lat, lng, qr_token }),
  });
}

export async function getMyToken() {
  if (USE_MOCKS) {
    await delay(150);
    return mockGetMyToken();
  }
  return request('/api/queue/me');
}

export async function leaveQueue() {
  if (USE_MOCKS) {
    await delay(200);
    return mockLeaveQueue();
  }
  return request('/api/queue/leave', { method: 'POST' });
}

// TEMP: real call lands in backend phase 2
export async function callNext(counterId, orgIdHint) {
  await delay(200);
  return mockCallNext(counterId, orgIdHint);
}

// TEMP: real call lands in backend phase 2
export async function skipToken(counterId, orgIdHint) {
  await delay(180);
  return mockSkipToken(counterId, orgIdHint);
}

// TEMP: real call lands in backend phase 2
export async function completeToken(counterId, orgIdHint) {
  await delay(180);
  return mockCompleteToken(counterId, orgIdHint);
}

// TEMP: real call lands in backend phase 2
export async function getCounters(orgId) {
  await delay(150);
  return mockGetCounters(orgId);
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
