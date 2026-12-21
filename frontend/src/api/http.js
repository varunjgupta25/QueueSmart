const API_BASE_URL = (import.meta.env?.VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '');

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
    response = await fetch(`${API_BASE_URL}${path}`, fetchOptions);
  } catch {
    throw { error: 'Network error', code: 'NETWORK_ERROR' };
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
