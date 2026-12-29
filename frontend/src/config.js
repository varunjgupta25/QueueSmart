export const USE_MOCKS = import.meta.env?.VITE_USE_MOCKS !== 'false';
export const REALTIME = import.meta.env?.VITE_REALTIME || (USE_MOCKS ? 'mock' : 'ws'); // 'mock' | 'ws'
export const TEAM_EMAIL =
  (import.meta.env?.VITE_TEAM_EMAIL || import.meta.env?.VITE_SUPPORT_EMAIL || '').trim() ||
  'team.code.it234@gmail.com';
export const SUPPORT_EMAIL =
  (import.meta.env?.VITE_SUPPORT_EMAIL || '').trim() || TEAM_EMAIL;

// Mirrors the backend 120s no-show grace period for called tokens
export const GRACE_SECONDS = 120;

function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function getOriginHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return '';
  }
}

function isViteDevOrigin(location) {
  const port = String(location?.port || '');
  const host = String(location?.host || '');
  return port === '5173' || /:5173$/.test(host);
}

export function getApiBaseUrl() {
  const configured = (
    import.meta.env?.VITE_API_BASE ||
    import.meta.env?.VITE_API_URL ||
    ''
  )
    .trim()
    .replace(/\/$/, '');

  if (typeof window !== 'undefined' && window.location?.hostname) {
    const pageHost = window.location.hostname;
    const pageProtocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
    const configuredIsLoopbackOrEmpty =
      !configured || isLoopbackHost(getOriginHostname(configured));

    if (configuredIsLoopbackOrEmpty && !isViteDevOrigin(window.location)) {
      return '';
    }
    if (pageProtocol === 'https:' && configuredIsLoopbackOrEmpty) {
      return '';
    }
    if (!configured || (!isLoopbackHost(pageHost) && isLoopbackHost(getOriginHostname(configured)))) {
      return `${pageProtocol}//${pageHost}:8000`;
    }
  }

  return configured || 'http://localhost:8000';
}

export function getWsBaseUrl() {
  const configured = (import.meta.env?.VITE_WS_URL || '').trim().replace(/\/$/, '');
  const apiConfigured = (
    import.meta.env?.VITE_API_BASE ||
    import.meta.env?.VITE_API_URL ||
    ''
  )
    .trim()
    .replace(/\/$/, '');

  if (configured && !isLoopbackHost(getOriginHostname(configured))) {
    return configured;
  }
  if (!configured && apiConfigured && !isLoopbackHost(getOriginHostname(apiConfigured))) {
    return apiConfigured.replace(/^http(s?):/, 'ws$1:');
  }

  if (typeof window !== 'undefined' && window.location?.hostname) {
    const pageHost = window.location.hostname;
    const pageProtocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
    const wsProtocol = pageProtocol === 'https:' ? 'wss:' : 'ws:';
    const configuredIsLoopbackOrEmpty =
      !configured || isLoopbackHost(getOriginHostname(configured));

    if (configuredIsLoopbackOrEmpty && !isViteDevOrigin(window.location)) {
      const host =
        window.location.host ||
        (window.location.port ? `${pageHost}:${window.location.port}` : pageHost);
      return `${wsProtocol}//${host}`;
    }
    if (pageProtocol === 'https:' && configuredIsLoopbackOrEmpty) {
      const host =
        window.location.host ||
        (window.location.port ? `${pageHost}:${window.location.port}` : pageHost);
      return `wss://${host}`;
    }
    if (!configured || (!isLoopbackHost(pageHost) && isLoopbackHost(getOriginHostname(configured)))) {
      return `ws://${pageHost}:8000`;
    }
  }

  if (configured) {
    return configured;
  }
  return getApiBaseUrl().replace(/^http(s?):/, 'ws$1:');
}
