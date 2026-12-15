const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '');

async function postAuthJson(path, payload) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    const err = new Error('Unable to reach the authentication server. Please check that the backend is running.');
    err.code = 'NETWORK_ERROR';
    throw err;
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const err = new Error(data?.error || `Request failed (${response.status}).`);
    err.code = data?.code || 'REQUEST_FAILED';
    err.status = response.status;
    err.retryAfter = response.headers.get('Retry-After');
    throw err;
  }

  return data;
}

export function requestOtp(email) {
  return postAuthJson('/api/auth/request-otp', { email });
}

export function verifyOtp(email, otp) {
  return postAuthJson('/api/auth/verify-otp', { email, otp });
}
