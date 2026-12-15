import { Navigate } from 'react-router-dom';
import { useAuth } from './AuthContext';

export function ProtectedRoute({ requiredRole, loginPath = '/login', children }) {
  const { isAuthenticated, user } = useAuth();

  if (!isAuthenticated) {
    return <Navigate to={loginPath} replace />;
  }

  if (requiredRole && user?.role !== requiredRole) {
    const fallbackHome = user?.role === 'staff' ? '/org' : '/user';
    return <Navigate to={fallbackHome} replace />;
  }

  return children;
}
