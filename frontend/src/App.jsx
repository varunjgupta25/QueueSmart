import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { ProtectedRoute } from './auth/ProtectedRoute';
import { LoginPage } from './pages/LoginPage';
import { VerifyOtpPage } from './pages/VerifyOtpPage';
import { UserBranchServicePage } from './pages/user/UserBranchServicePage';
import { UserCheckInPage } from './pages/user/UserCheckInPage';
import { UserLiveTokenPage } from './pages/user/UserLiveTokenPage';
import { OrgLoginPage } from './pages/org/OrgLoginPage';
import { OrgCounterPage } from './pages/org/OrgCounterPage';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/verify" element={<VerifyOtpPage />} />

          <Route
            path="/user"
            element={
              <ProtectedRoute requiredRole="user" loginPath="/login">
                <UserBranchServicePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/user/checkin"
            element={
              <ProtectedRoute requiredRole="user" loginPath="/login">
                <UserCheckInPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/user/token"
            element={
              <ProtectedRoute requiredRole="user" loginPath="/login">
                <UserLiveTokenPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/user/*"
            element={
              <ProtectedRoute requiredRole="user" loginPath="/login">
                <Navigate to="/user" replace />
              </ProtectedRoute>
            }
          />

          <Route path="/org/login" element={<OrgLoginPage />} />
          <Route
            path="/org/*"
            element={
              <ProtectedRoute requiredRole="staff" loginPath="/org/login">
                <OrgCounterPage />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
