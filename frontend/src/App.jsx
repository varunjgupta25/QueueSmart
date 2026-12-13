import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueueProvider } from './context/QueueContext';
import { DemoBar } from './components/DemoBar';
import { UserLoginPage } from './pages/user/UserLoginPage';
import { UserOtpPage } from './pages/user/UserOtpPage';
import { QrScannerPage } from './pages/user/QrScannerPage';
import { BranchServicePickerPage } from './pages/user/BranchServicePickerPage';
import { CheckInPage } from './pages/user/CheckInPage';
import { LiveTokenPage } from './pages/user/LiveTokenPage';
import { CalledStatePage } from './pages/user/CalledStatePage';
import { StaffLoginPage } from './pages/org/StaffLoginPage';
import { CounterScreenPage } from './pages/org/CounterScreenPage';
import { ManagerDashboardPage } from './pages/org/ManagerDashboardPage';
import { EntranceQrDisplayPage } from './pages/org/EntranceQrDisplayPage';

export default function App() {
  return (
    <QueueProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<UserLoginPage />} />
          <Route path="/otp" element={<UserOtpPage />} />
          <Route path="/qr-scanner" element={<QrScannerPage />} />
          <Route path="/services" element={<BranchServicePickerPage />} />
          <Route path="/check-in" element={<CheckInPage />} />
          <Route path="/token" element={<LiveTokenPage />} />
          <Route path="/called" element={<CalledStatePage />} />

          <Route path="/staff/login" element={<StaffLoginPage />} />
          <Route path="/staff/counter" element={<CounterScreenPage />} />
          <Route path="/staff/dashboard" element={<ManagerDashboardPage />} />
          <Route path="/staff/qr" element={<EntranceQrDisplayPage />} />

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
        <DemoBar />
      </BrowserRouter>
    </QueueProvider>
  );
}
