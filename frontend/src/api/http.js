import { getApiBaseUrl } from '../config';

const AUTH_EXEMPT_PATHS = new Set([
  '/api/auth/request-otp',
  '/api/auth/verify-otp',
  '/api/auth/staff/verify-otp',
  '/api/auth/demo-staff',
]);
const SESSION_EXPIRED_KEY = 'queuesmart_session_expired';
const SESSION_EXPIRED_MSG = 'Session expired. Please sign in again.';

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

export function consumeSessionExpiredMessage() {
  try {
    const msg = sessionStorage.getItem(SESSION_EXPIRED_KEY) || '';
    if (msg) {
      sessionStorage.removeItem(SESSION_EXPIRED_KEY);
    }
    return msg;
  } catch {
    return '';
  }
}

export function handleUnauthorized() {
  const isOrgArea =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/org');
  const targetLogin = isOrgArea ? '/org/login' : '/login';

  try {
    localStorage.removeItem('queuesmart_token');
    localStorage.removeItem('queuesmart_user');
    sessionStorage.removeItem('queuesmart_tab_token');
    sessionStorage.removeItem('queuesmart_tab_user');
    sessionStorage.removeItem('queuesmart_pending_email');
    sessionStorage.setItem(SESSION_EXPIRED_KEY, SESSION_EXPIRED_MSG);
  } catch {
    // Ignore storage errors
  }

  if (typeof unauthorizedHandler === 'function') {
    unauthorizedHandler(targetLogin);
    return;
  }

  if (typeof window !== 'undefined' && window.location.pathname !== targetLogin) {
    window.location.replace(targetLogin);
  }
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

export async function request(path, options = {}) {
  const token = getStoredToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const fetchOptions = {
    ...options,
    headers,
  };

  if (
    fetchOptions.body !== undefined &&
    fetchOptions.body !== null &&
    typeof fetchOptions.body !== 'string'
  ) {
    fetchOptions.body = JSON.stringify(fetchOptions.body);
  }

  let response;
  try {
    response = await fetch(`${getApiBaseUrl()}${path}`, fetchOptions);
  } catch {
    throw { error: 'Network error', code: 'NETWORK_ERROR' };
  }

  if (response.status === 401 && !AUTH_EXEMPT_PATHS.has(path)) {
    handleUnauthorized();
    throw { error: SESSION_EXPIRED_MSG, code: 'SESSION_EXPIRED' };
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const errObj = {
      error: data?.error || `Request failed (${response.status}).`,
      code: data?.code || 'REQUEST_FAILED',
      status: response.status,
    };

    if (response.status === 429) {
      const retryHeader = response.headers.get('Retry-After');
      if (retryHeader !== null) {
        const retryAfter = Number(retryHeader);
        if (Number.isFinite(retryAfter)) {
          errObj.retry_after = retryAfter;
        }
      }
    }

    throw errObj;
  }

  return data;
}
