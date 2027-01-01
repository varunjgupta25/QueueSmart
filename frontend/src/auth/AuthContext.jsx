import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { closeAllRealtime } from '../api';
import { setUnauthorizedHandler } from '../api/http';

const TOKEN_KEY = 'queuesmart_token';
const USER_KEY = 'queuesmart_user';
const TAB_TOKEN_KEY = 'queuesmart_tab_token';
const TAB_USER_KEY = 'queuesmart_tab_user';
const PENDING_EMAIL_KEY = 'queuesmart_pending_email';
const USER_PROFILES_KEY = 'queuesmart_user_profiles_v2';

function readProfilesMap() {
  try {
    const raw = localStorage.getItem(USER_PROFILES_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function readSavedProfileForEmail(email) {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return null;
  const map = readProfilesMap();
  const profile = map[key];
  if (!profile || typeof profile !== 'object') return null;
  if (!profile.display_name || String(profile.display_name).trim().length < 2) return null;
  return profile;
}

export function saveProfileForEmail(email, profile) {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return;
  try {
    const map = readProfilesMap();
    map[key] = {
      display_name: String(profile.display_name || '').trim(),
      consent_at: profile.consent_at || new Date().toISOString(),
      consent_version: profile.consent_version || '2026-12-27',
    };
    localStorage.setItem(USER_PROFILES_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function isProfileComplete(user) {
  if (!user) return false;
  if (user.role !== 'user') return true;
  if (user.display_name && String(user.display_name).trim().length >= 2 && user.consent_at) {
    return true;
  }
  return Boolean(readSavedProfileForEmail(user.email));
}

function hydrateUserWithProfile(user) {
  if (!user || !user.email) return user;
  if (user.role !== 'user') return user;
  if (user.display_name && user.consent_at) {
    saveProfileForEmail(user.email, user);
    return { ...user, profile_completed: true };
  }
  const saved = readSavedProfileForEmail(user.email);
  if (!saved) return user;
  return {
    ...user,
    ...saved,
    profile_completed: true,
  };
}

function readStoredAuth() {
  try {
    const tabToken = sessionStorage.getItem(TAB_TOKEN_KEY);
    const rawTabUser = sessionStorage.getItem(TAB_USER_KEY);
    if (tabToken && rawTabUser) {
      const tabUser = JSON.parse(rawTabUser);
      if (tabUser?.email && tabUser?.role) {
        return { token: tabToken, user: hydrateUserWithProfile(tabUser) };
      }
    }

    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    const parsedUser = rawUser ? JSON.parse(rawUser) : null;
    if (token && parsedUser && parsedUser.email && parsedUser.role) {
      const hydrated = hydrateUserWithProfile(parsedUser);
      sessionStorage.setItem(TAB_TOKEN_KEY, token);
      sessionStorage.setItem(TAB_USER_KEY, JSON.stringify(hydrated));
      return { token, user: hydrated };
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
    const { token, user, home_path } = authPayload || {};
    if (!token || !user) return;
    const hydratedUser = hydrateUserWithProfile({
      ...user,
      ...(home_path ? { home_path } : {}),
    });
    setAuth({ token, user: hydratedUser });
    setPendingEmailState('');
    try {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(hydratedUser));
      sessionStorage.setItem(TAB_TOKEN_KEY, token);
      sessionStorage.setItem(TAB_USER_KEY, JSON.stringify(hydratedUser));
      sessionStorage.removeItem(PENDING_EMAIL_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const updateProfile = useCallback((profile) => {
    setAuth((prev) => {
      if (!prev?.user) return prev;
      const savedPayload = {
        display_name: String(profile.display_name || '').trim(),
        consent_at: profile.consent_at || new Date().toISOString(),
        consent_version: profile.consent_version || '2026-12-27',
      };
      saveProfileForEmail(prev.user.email, savedPayload);
      const nextUser = {
        ...prev.user,
        ...savedPayload,
        profile_completed: true,
      };
      try {
        localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
        sessionStorage.setItem(TAB_USER_KEY, JSON.stringify(nextUser));
      } catch {
        // Ignore storage errors
      }
      return { ...prev, user: nextUser };
    });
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
      updateProfile,
      logout,
    }),
    [auth, pendingEmail, setPendingEmail, login, updateProfile, logout]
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
