import { Navigate } from 'react-router-dom';
import { useAuth } from './AuthContext';

export function isStaffPortalRole(role) {
  return role === 'staff' || role === 'admin';
}

export function ProtectedRoute({ requiredRole, loginPath = '/login', children }) {
  const { isAuthenticated, user } = useAuth();

  if (!isAuthenticated) {
    return <Navigate to={loginPath} replace />;
  }

  if (requiredRole === 'staff') {
    if (!isStaffPortalRole(user?.role)) {
      return <Navigate to="/user" replace />;
    }
    return children;
  }

  if (requiredRole && user?.role !== requiredRole) {
    const fallbackHome = isStaffPortalRole(user?.role) ? '/org' : '/user';
    return <Navigate to={fallbackHome} replace />;
  }

  return children;
}
