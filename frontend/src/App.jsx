import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { RequireRole } from './auth/ProtectedRoute';
import { LoginPage } from './pages/LoginPage';
import { VerifyOtpPage } from './pages/VerifyOtpPage';
import { UserCheckInPage } from './pages/user/UserCheckInPage';
import { UserLiveTokenPage } from './pages/user/UserLiveTokenPage';
import { UserProfilePage } from './pages/user/UserProfilePage';
import { OrgLoginPage } from './pages/org/OrgLoginPage';
import { OrgCounterPage } from './pages/org/OrgCounterPage';
import { OrgEntranceQrPage } from './pages/org/OrgEntranceQrPage';
import { OrgDashboardPage } from './pages/org/OrgDashboardPage';
import { SuperAdminPage } from './pages/org/SuperAdminPage';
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
              <RequireRole allowedRoles={['user']} loginPath="/login">
                <UserProfilePage />
              </RequireRole>
            }
          />
          <Route
            path="/user"
            element={
              <RequireRole allowedRoles={['user']} loginPath="/login" requireProfile>
                <UserCheckInPage />
              </RequireRole>
            }
          />
          <Route
            path="/user/checkin"
            element={
              <RequireRole allowedRoles={['user']} loginPath="/login" requireProfile>
                <UserCheckInPage />
              </RequireRole>
            }
          />
          <Route
            path="/user/token"
            element={
              <RequireRole allowedRoles={['user']} loginPath="/login" requireProfile>
                <UserLiveTokenPage />
              </RequireRole>
            }
          />
          <Route
            path="/user/*"
            element={
              <RequireRole allowedRoles={['user']} loginPath="/login">
                <Navigate to="/user" replace />
              </RequireRole>
            }
          />

          {/* Shared Staff / Manager / Super Admin Login */}
          <Route path="/staff" element={<OrgLoginPage />} />
          <Route path="/org/login" element={<Navigate to="/staff" replace />} />

          <Route
            path="/super-admin"
            element={
              <RequireRole allowedRoles={['super_admin']} loginPath="/staff">
                <SuperAdminPage />
              </RequireRole>
            }
          />

          <Route
            path="/manager"
            element={
              <RequireRole allowedRoles={['manager']} loginPath="/staff">
                <OrgDashboardPage />
              </RequireRole>
            }
          />
          <Route
            path="/manager/entrance-qr"
            element={
              <RequireRole allowedRoles={['manager']} loginPath="/staff">
                <OrgEntranceQrPage />
              </RequireRole>
            }
          />

          <Route
            path="/counter"
            element={
              <RequireRole allowedRoles={['staff', 'manager']} loginPath="/staff">
                <OrgCounterPage />
              </RequireRole>
            }
          />

          {/* Legacy /org/* redirects */}
          <Route path="/org" element={<Navigate to="/manager" replace />} />
          <Route path="/org/dashboard" element={<Navigate to="/manager" replace />} />
          <Route path="/org/counter" element={<Navigate to="/counter" replace />} />
          <Route path="/org/entrance-qr" element={<Navigate to="/manager/entrance-qr" replace />} />
          <Route path="/org/*" element={<Navigate to="/staff" replace />} />

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
        <OfflineBanner />
        <InstallAppPrompt />
        <StorageNoticeBanner />
      </BrowserRouter>
    </AuthProvider>
  );
}
