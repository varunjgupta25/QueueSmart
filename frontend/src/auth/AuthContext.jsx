import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { closeAllRealtime } from '../api';
import { setUnauthorizedHandler } from '../api/http';

const TOKEN_KEY = 'queuesmart_token';
const USER_KEY = 'queuesmart_user';
const TAB_TOKEN_KEY = 'queuesmart_tab_token';
const TAB_USER_KEY = 'queuesmart_tab_user';
const PENDING_EMAIL_KEY = 'queuesmart_pending_email';

function readStoredAuth() {
  try {
    const tabToken = sessionStorage.getItem(TAB_TOKEN_KEY);
    const rawTabUser = sessionStorage.getItem(TAB_USER_KEY);
    if (tabToken && rawTabUser) {
      const tabUser = JSON.parse(rawTabUser);
      if (tabUser?.email && tabUser?.role) {
        return { token: tabToken, user: tabUser };
      }
    }

    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    const user = rawUser ? JSON.parse(rawUser) : null;
    if (token && user && user.email && user.role) {
      sessionStorage.setItem(TAB_TOKEN_KEY, token);
      sessionStorage.setItem(TAB_USER_KEY, JSON.stringify(user));
      return { token, user };
    }
  } catch {
    // Ignore corrupted storage entries
  }
  return { token: null, user: null };
}

function readPendingEmail() {
  try {
    return sessionStorage.getItem(PENDING_EMAIL_KEY) || '';
  } catch {
    return '';
  }
}

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [auth, setAuth] = useState(() => readStoredAuth());
  const [pendingEmail, setPendingEmailState] = useState(() => readPendingEmail());

  const setPendingEmail = useCallback((email) => {
    const clean = String(email || '').trim();
    setPendingEmailState(clean);
    try {
      if (clean) {
        sessionStorage.setItem(PENDING_EMAIL_KEY, clean);
      } else {
        sessionStorage.removeItem(PENDING_EMAIL_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const login = useCallback((authPayload) => {
    const { token, user } = authPayload || {};
    if (!token || !user) return;
    setAuth({ token, user });
    setPendingEmailState('');
    try {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
      sessionStorage.setItem(TAB_TOKEN_KEY, token);
      sessionStorage.setItem(TAB_USER_KEY, JSON.stringify(user));
      sessionStorage.removeItem(PENDING_EMAIL_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const logout = useCallback(() => {
    closeAllRealtime();
    setAuth({ token: null, user: null });
    setPendingEmailState('');
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      sessionStorage.removeItem(TAB_TOKEN_KEY);
      sessionStorage.removeItem(TAB_USER_KEY);
      sessionStorage.removeItem(PENDING_EMAIL_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      logout();
    });
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  const value = useMemo(
    () => ({
      token: auth.token,
      user: auth.user,
      isAuthenticated: Boolean(auth.token && auth.user),
      pendingEmail,
      setPendingEmail,
      login,
      logout,
    }),
    [auth, pendingEmail, setPendingEmail, login, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
