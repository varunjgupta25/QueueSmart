import { USE_MOCKS } from '../config';
import authMocks from '../mocks/auth.json';
import { handleUnauthorized, request } from './http';
import {
  mockAddOrgStaff,
  mockCallNext,
  mockCompleteToken,
  mockCreateCounter,
  mockCreateService,
  mockDeleteService,
  mockDropCounter,
  mockGetCounters,
  mockGetMyToken,
  mockGetOrgCheckInInfo,
  mockGetOrgQr,
  mockGetOrgStaff,
  mockGetOrgStats,
  mockGetOrgs,
  mockGetServiceCatalog,
  mockGetServices,
  mockJoinQueue,
  mockLeaveQueue,
  mockLookupBranchByQr,
  mockRemoveOrgStaff,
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

export async function requestOtp(email, { portal = 'user' } = {}) {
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
    body: JSON.stringify({ email: trimmedEmail, portal }),
  });
}

export async function verifyOtp(email, otp, { portal = 'user' } = {}) {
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
    body: JSON.stringify({ email: trimmedEmail, otp: trimmedOtp, portal }),
  });
}

export async function getPublicConfig() {
  if (USE_MOCKS) {
    return {
      demo_staff_enabled: false,
      demo_staff_org_id: 'demo-branch',
      demo_staff_email: null,
    };
  }
  return request('/api/config/public');
}

export async function demoStaffLogin() {
  if (USE_MOCKS) {
    throw {
      error: 'Demo sandbox login is only available against the live backend.',
      code: 'DEMO_MODE_DISABLED',
      status: 403,
    };
  }
  return request('/api/auth/demo-staff', {
    method: 'POST',
  });
}

// TEMP: persist profile locally until backend user-profile endpoint is wired to counter views
export async function saveUserProfile({ full_name, phone_number, age }) {
  await delay(120);
  return {
    full_name: String(full_name || '').trim(),
    phone_number: String(phone_number || '').trim(),
    age: Number(age),
    profile_completed: true,
  };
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

export async function getServiceCatalog(orgId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetServiceCatalog(orgId);
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/services/catalog`);
}

export async function createService(orgId, { name, prefix, code, avg_service_seconds }) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockCreateService(orgId, { name, prefix, code, avg_service_seconds });
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/services`, {
    method: 'POST',
    body: JSON.stringify({
      name,
      ...(prefix ? { prefix } : {}),
      ...(code ? { code } : {}),
      ...(typeof avg_service_seconds === 'number' && Number.isFinite(avg_service_seconds)
        ? { avg_service_seconds }
        : {}),
    }),
  });
}

export async function deleteService(orgId, serviceId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockDeleteService(orgId, serviceId);
  }
  return request(
    `/api/orgs/${encodeURIComponent(orgId)}/services/${encodeURIComponent(serviceId)}`,
    { method: 'DELETE' }
  );
}

// TEMP: real call lands when backend queue join endpoint is swapped in
export async function joinQueue({
  org_id,
  service,
  lat = 0,
  lng = 0,
  accuracy,
  qr_token = '',
}) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(250);
    return mockJoinQueue({ org_id, service, lat, lng, qr_token });
  }
  return request('/api/queue/join', {
    method: 'POST',
    body: JSON.stringify({
      org_id,
      service,
      lat,
      lng,
      ...(typeof accuracy === 'number' && Number.isFinite(accuracy) ? { accuracy } : {}),
      qr_token,
    }),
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

export async function createCounter(orgId, { service, counter_id, label }) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockCreateCounter(orgId, { service, counter_id, label });
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/counters`, {
    method: 'POST',
    body: JSON.stringify({
      service,
      ...(counter_id ? { counter_id } : {}),
      ...(label ? { label } : {}),
    }),
  });
}

export async function dropCounter(orgId, counterId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockDropCounter(orgId, counterId);
  }
  return request(
    `/api/orgs/${encodeURIComponent(orgId)}/counters/${encodeURIComponent(counterId)}`,
    { method: 'DELETE' }
  );
}

export async function lookupBranchByQr({ qr_token, lat, lng, accuracy }) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockLookupBranchByQr({ qr_token, lat, lng });
  }
  return request('/api/orgs/qr/lookup', {
    method: 'POST',
    cache: 'no-store',
    body: JSON.stringify({
      qr_token,
      ...(typeof lat === 'number' ? { lat } : {}),
      ...(typeof lng === 'number' ? { lng } : {}),
      ...(typeof accuracy === 'number' && Number.isFinite(accuracy) ? { accuracy } : {}),
    }),
  });
}

export async function getOrgCheckInInfo(orgId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetOrgCheckInInfo(orgId);
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/check-in-info`, {
    cache: 'no-store',
  });
}

export async function getOrgStaff(orgId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetOrgStaff(orgId);
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/staff`);
}

export async function addOrgStaff(orgId, { email, role = 'staff' }) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockAddOrgStaff(orgId, { email, role });
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/staff`, {
    method: 'POST',
    body: JSON.stringify({ email, role }),
  });
}

export async function removeOrgStaff(orgId, emailOrId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockRemoveOrgStaff(orgId, emailOrId);
  }
  return request(
    `/api/orgs/${encodeURIComponent(orgId)}/staff/${encodeURIComponent(emailOrId)}`,
    { method: 'DELETE' }
  );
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
