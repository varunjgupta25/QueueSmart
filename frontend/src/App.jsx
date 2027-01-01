import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { ProtectedRoute } from './auth/ProtectedRoute';
import { LoginPage } from './pages/LoginPage';
import { VerifyOtpPage } from './pages/VerifyOtpPage';
import { UserCheckInPage } from './pages/user/UserCheckInPage';
import { UserLiveTokenPage } from './pages/user/UserLiveTokenPage';
import { UserProfilePage } from './pages/user/UserProfilePage';
import { OrgLoginPage } from './pages/org/OrgLoginPage';
import { OrgCounterPage } from './pages/org/OrgCounterPage';
import { OrgEntranceQrPage } from './pages/org/OrgEntranceQrPage';
import { OrgDashboardPage } from './pages/org/OrgDashboardPage';
import { AboutPage } from './pages/AboutPage';
import { ContactPage } from './pages/ContactPage';
import { PrivacyPolicyPage } from './pages/PrivacyPolicyPage';
import { CookiePolicyPage } from './pages/CookiePolicyPage';
import { TermsPage } from './pages/TermsPage';
import { InstallAppPrompt } from './components/InstallAppPrompt';
import { OfflineBanner } from './components/OfflineBanner';
import { StorageNoticeBanner } from './components/StorageNoticeBanner';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/verify" element={<VerifyOtpPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/privacy" element={<PrivacyPolicyPage />} />
          <Route path="/cookies" element={<CookiePolicyPage />} />
          <Route path="/terms" element={<TermsPage />} />

          <Route
            path="/user/profile"
            element={
              <ProtectedRoute requiredRole="user" loginPath="/login">
                <UserProfilePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/user"
            element={
              <ProtectedRoute requiredRole="user" loginPath="/login" requireProfile>
                <UserCheckInPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/user/checkin"
            element={
              <ProtectedRoute requiredRole="user" loginPath="/login" requireProfile>
                <UserCheckInPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/user/token"
            element={
              <ProtectedRoute requiredRole="user" loginPath="/login" requireProfile>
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
            path="/org"
            element={
              <ProtectedRoute requiredRole="staff" loginPath="/org/login">
                <Navigate to="/org/dashboard" replace />
              </ProtectedRoute>
            }
          />
          <Route
            path="/org/dashboard"
            element={
              <ProtectedRoute requiredRole="staff" loginPath="/org/login">
                <OrgDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/org/counter"
            element={
              <ProtectedRoute requiredRole="staff" loginPath="/org/login">
                <OrgCounterPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/org/entrance-qr"
            element={
              <ProtectedRoute requiredRole="staff" loginPath="/org/login">
                <OrgEntranceQrPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/org/*"
            element={
              <ProtectedRoute requiredRole="staff" loginPath="/org/login">
                <Navigate to="/org/dashboard" replace />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
        <OfflineBanner />
        <InstallAppPrompt />
        <StorageNoticeBanner />
      </BrowserRouter>
    </AuthProvider>
  );
}
