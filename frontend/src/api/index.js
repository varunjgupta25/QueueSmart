import { USE_MOCKS } from '../config';
import authMocks from '../mocks/auth.json';
import { handleUnauthorized, request } from './http';
import {
  getMockServiceTokens,
  mockAddOrgStaff,
  mockAssignSuperAdminManager,
  mockCallNext,
  mockCompleteToken,
  mockCreateCounter,
  mockCreateService,
  mockCreateSuperAdminOrg,
  mockDeleteService,
  mockDropCounter,
  mockGetCounterQr,
  mockGetCounters,
  mockGetManagerCounters,
  mockGetManagerQr,
  mockGetMyToken,
  mockGetOrgCheckInInfo,
  mockGetOrgStaff,
  mockGetOrgStats,
  mockGetOrgs,
  mockGetServiceCatalog,
  mockGetServices,
  mockGetSuperAdminManagers,
  mockGetSuperAdminOrgs,
  mockJoinQueue,
  mockLeaveQueue,
  mockLookupBranchByQr,
  mockPatchSuperAdminOrg,
  mockPauseManagerQr,
  mockRecallToken,
  mockRegenerateManagerQr,
  mockRemoveOrgStaff,
  mockRemoveSuperAdminManager,
  mockResumeManagerQr,
  mockSkipToken,
  mockUpdateCounter,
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
    const lower = trimmedEmail.toLowerCase();
    let role = 'user';
    let home_path = '/user';
    let org_id;
    if (portal === 'staff') {
      if (lower.includes('super')) {
        role = 'super_admin';
        home_path = '/super-admin';
      } else if (lower.includes('manager') || lower.includes('admin')) {
        role = 'manager';
        home_path = '/manager';
        org_id = 'o1';
      } else {
        role = 'staff';
        home_path = '/counter';
        org_id = 'o1';
      }
    }
    const template = role === 'user' ? authMocks.userAuthResponse : authMocks.staffAuthResponse;
    return {
      token: template.token,
      home_path,
      user: {
        email: trimmedEmail,
        role,
        strikes: template.user.strikes,
        ...(org_id ? { org_id } : {}),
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
  return request('/api/auth/demo-staff', { method: 'POST' });
}

export async function saveUserProfile({
  display_name,
  consent = true,
  consent_version = '2026-12-27',
}) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(120);
    return {
      display_name: String(display_name || '').trim(),
      consent_at: new Date().toISOString(),
      consent_version,
    };
  }
  return request('/api/me/profile', {
    method: 'PATCH',
    body: JSON.stringify({
      display_name: String(display_name || '').trim(),
      consent: Boolean(consent),
      consent_version,
    }),
  });
}

export async function getOrgs() {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(180);
    return mockGetOrgs();
  }
  return request('/api/orgs');
}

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

export async function createService(orgId, { name, prefix, code }) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockCreateService(orgId, { name, prefix, code });
  }
  return request('/api/manager/services', {
    method: 'POST',
    body: JSON.stringify({
      name,
      ...(prefix ? { prefix } : {}),
      ...(code ? { code } : {}),
    }),
  });
}

export async function deleteService(orgId, serviceId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockDeleteService(orgId, serviceId);
  }
  return request(`/api/manager/services/${encodeURIComponent(serviceId)}`, {
    method: 'DELETE',
  });
}

export async function joinQueue({ org_id, service, lat, lng, accuracy_m, qr_token = '' }) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(250);
    return mockJoinQueue({ org_id, service, lat: lat ?? 0, lng: lng ?? 0, qr_token });
  }
  return request('/api/queue/join', {
    method: 'POST',
    body: JSON.stringify({
      org_id,
      service,
      ...(typeof lat === 'number' && Number.isFinite(lat) ? { lat } : {}),
      ...(typeof lng === 'number' && Number.isFinite(lng) ? { lng } : {}),
      ...(typeof accuracy_m === 'number' && Number.isFinite(accuracy_m) ? { accuracy_m } : {}),
      qr_token,
    }),
  });
}

export async function getMyToken() {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetMyToken();
  }
  return request('/api/queue/me');
}

export async function leaveQueue() {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(200);
    return mockLeaveQueue();
  }
  return request('/api/queue/leave', { method: 'POST' });
}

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

export async function recallToken(counterId, orgIdHint) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockRecallToken(counterId, orgIdHint);
  }
  return request(`/api/counter/${encodeURIComponent(counterId)}/recall`, {
    method: 'POST',
  });
}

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

export async function getCounters(orgId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetCounters(orgId);
  }
  return request(`/api/orgs/${encodeURIComponent(orgId)}/counters`);
}

export async function getCounterQr(counterId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(100);
    return mockGetCounterQr(counterId);
  }
  return request(`/api/counter/${encodeURIComponent(counterId)}/qr`, {
    cache: 'no-store',
  });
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

// Manager APIs
export async function getManagerOverview(orgIdHint) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetOrgStats(orgIdHint || 'o1');
  }
  return request('/api/manager/overview');
}

export async function getManagerCounters(orgIdHint) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetManagerCounters(orgIdHint || 'o1');
  }
  return request('/api/manager/counters');
}

export async function createCounter(_orgId, { name, label, service, status = 'active', counter_id }) {
  const counterName = String(name || label || '').trim();
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockCreateCounter(_orgId || 'o1', { service, counter_id, label: counterName });
  }
  return request('/api/manager/counters', {
    method: 'POST',
    body: JSON.stringify({
      name: counterName || service,
      service,
      status,
      ...(counter_id ? { counter_id } : {}),
    }),
  });
}

export async function updateManagerCounter(counterId, { name, service, status }, orgIdHint) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockUpdateCounter(orgIdHint || 'o1', counterId, { name, service, status });
  }
  return request(`/api/manager/counters/${encodeURIComponent(counterId)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      ...(name !== undefined ? { name } : {}),
      ...(service !== undefined ? { service } : {}),
      ...(status !== undefined ? { status } : {}),
    }),
  });
}

export async function dropCounter(_orgId, counterId) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockDropCounter(_orgId || 'o1', counterId);
  }
  return request(`/api/manager/counters/${encodeURIComponent(counterId)}`, {
    method: 'DELETE',
  });
}

export async function getOrgStaff(orgIdHint) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetOrgStaff(orgIdHint || 'o1');
  }
  return request('/api/manager/staff');
}

export async function addOrgStaff(_orgId, { email }) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockAddOrgStaff(_orgId || 'o1', { email, role: 'staff' });
  }
  return request('/api/manager/staff', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function removeOrgStaff(_orgId, email) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockRemoveOrgStaff(_orgId || 'o1', email);
  }
  return request(`/api/manager/staff/${encodeURIComponent(email)}`, {
    method: 'DELETE',
  });
}

export async function getManagerQr(orgIdHint) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(120);
    return mockGetManagerQr(orgIdHint || 'o1');
  }
  return request('/api/manager/qr', { cache: 'no-store' });
}

export async function pauseManagerQr() {
  if (USE_MOCKS) {
    assertMockSessionValid();
    return mockPauseManagerQr();
  }
  return request('/api/manager/qr/pause', { method: 'POST' });
}

export async function resumeManagerQr() {
  if (USE_MOCKS) {
    assertMockSessionValid();
    return mockResumeManagerQr();
  }
  return request('/api/manager/qr/resume', { method: 'POST' });
}

export async function regenerateManagerQr(orgIdHint) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    return mockRegenerateManagerQr(orgIdHint || 'o1');
  }
  return request('/api/manager/qr/regenerate', { method: 'POST' });
}

// Super Admin APIs
export async function getSuperAdminOrgs() {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetSuperAdminOrgs();
  }
  return request('/api/super-admin/orgs');
}

export async function createSuperAdminOrg(payload) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockCreateSuperAdminOrg(payload);
  }
  return request('/api/super-admin/orgs', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function patchSuperAdminOrg(orgId, payload) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockPatchSuperAdminOrg(orgId, payload);
  }
  return request(`/api/super-admin/orgs/${encodeURIComponent(orgId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function getSuperAdminManagers() {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockGetSuperAdminManagers();
  }
  return request('/api/super-admin/managers');
}

export async function assignSuperAdminManager({ email, org_id }) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockAssignSuperAdminManager({ email, org_id });
  }
  return request('/api/super-admin/managers', {
    method: 'POST',
    body: JSON.stringify({ email, org_id }),
  });
}

export async function removeSuperAdminManager(email) {
  if (USE_MOCKS) {
    assertMockSessionValid();
    await delay(150);
    return mockRemoveSuperAdminManager(email);
  }
  return request(`/api/super-admin/managers/${encodeURIComponent(email)}`, {
    method: 'DELETE',
  });
}

export async function lookupBranchByQr({ qr_token, lat, lng, accuracy_m }) {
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
      ...(typeof lat === 'number' && Number.isFinite(lat) ? { lat } : {}),
      ...(typeof lng === 'number' && Number.isFinite(lng) ? { lng } : {}),
      ...(typeof accuracy_m === 'number' && Number.isFinite(accuracy_m) ? { accuracy_m } : {}),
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
