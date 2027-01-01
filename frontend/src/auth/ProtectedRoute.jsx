import { Navigate } from 'react-router-dom';
import { isProfileComplete, useAuth } from './AuthContext';

export function normalizeRole(role) {
  const raw = String(role || '').trim().toLowerCase();
  return raw === 'admin' ? 'manager' : raw;
}

export function isStaffPortalRole(role) {
  const norm = normalizeRole(role);
  return norm === 'staff' || norm === 'manager' || norm === 'super_admin';
}

export function getRoleHomePath(role, user) {
  const norm = normalizeRole(role);
  if (norm === 'super_admin') return '/super-admin';
  if (norm === 'manager') return '/manager';
  if (norm === 'staff') return '/counter';
  if (user && !isProfileComplete(user)) return '/user/profile';
  return '/user';
}

export function RequireRole({
  allowedRoles,
  requiredRole,
  requireProfile = false,
  loginPath = '/login',
  children,
}) {
  const { isAuthenticated, user } = useAuth();

  if (!isAuthenticated) {
    return <Navigate to={loginPath} replace />;
  }

  const role = normalizeRole(user?.role);
  const allowedList = Array.isArray(allowedRoles)
    ? allowedRoles.map(normalizeRole)
    : requiredRole
      ? [normalizeRole(requiredRole)]
      : null;

  if (allowedList && !allowedList.includes(role)) {
    return <Navigate to={getRoleHomePath(role, user)} replace />;
  }

  if (role === 'user' && requireProfile && !isProfileComplete(user)) {
    return <Navigate to="/user/profile" replace />;
  }

  return children;
}

export const ProtectedRoute = RequireRole;
