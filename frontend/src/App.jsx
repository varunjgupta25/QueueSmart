import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { ProtectedRoute } from './auth/ProtectedRoute';
import { LoginPage } from './pages/LoginPage';
import { VerifyOtpPage } from './pages/VerifyOtpPage';
import { UserHomePage } from './pages/user/UserHomePage';
import { OrgLoginPage } from './pages/org/OrgLoginPage';
import { OrgDashboardPage } from './pages/org/OrgDashboardPage';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/verify" element={<VerifyOtpPage />} />

          <Route
            path="/user/*"
            element={
              <ProtectedRoute requiredRole="user" loginPath="/login">
                <UserHomePage />
              </ProtectedRoute>
            }
          />

          <Route path="/org/login" element={<OrgLoginPage />} />
          <Route
            path="/org/*"
            element={
              <ProtectedRoute requiredRole="staff" loginPath="/org/login">
                <OrgDashboardPage />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
