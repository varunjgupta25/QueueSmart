import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { requestOtp, verifyOtp } from '../api';
import { getErrorMessage } from '../api/errorMessages';
import { isProfileComplete, useAuth } from '../auth/AuthContext';
import { isStaffPortalRole } from '../auth/ProtectedRoute';
import { AlertBanner } from '../components/AlertBanner';
import { Footer } from '../components/Footer';
import { OtpInput } from '../components/OtpInput';
import { AuthCardSkeleton } from '../components/Skeletons';

export function VerifyOtpPage() {
  const { isAuthenticated, user, pendingEmail, login } = useAuth();
  const [otp, setOtp] = useState('');
  const [seconds, setSeconds] = useState(30);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    if (seconds <= 0) return undefined;
    const timer = setInterval(() => {
      setSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [seconds]);

  if (isAuthenticated) {
    const target = isStaffPortalRole(user?.role)
      ? '/org'
      : isProfileComplete(user)
        ? '/user'
        : '/user/profile';
    return <Navigate to={target} replace />;
  }

  if (!pendingEmail) {
    return <Navigate to="/login" replace />;
  }

  const handleVerify = async (e) => {
    e.preventDefault();
    if (verifying) return;

    if (otp.length < 6) {
      setErrorMessage('Please enter all 6 digits from your email.');
      return;
    }

    setVerifying(true);
    setErrorMessage('');
    setInfoMessage('');
    try {
      const result = await verifyOtp(pendingEmail, otp);
      login(result);
      const nextRoute = isStaffPortalRole(result.user.role)
        ? '/org'
        : isProfileComplete(result.user)
          ? '/user'
          : '/user/profile';
      navigate(nextRoute, { replace: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Invalid OTP. Please try again.'));
      setOtp('');
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (resending || seconds > 0) return;
    setResending(true);
    setErrorMessage('');
    setInfoMessage('');
    try {
      await requestOtp(pendingEmail);
      setSeconds(30);
      setOtp('');
      setInfoMessage(`A new 6-digit code was sent to ${pendingEmail}.`);
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Could not resend OTP.'));
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <main className="min-h-screen w-full max-w-[390px] mx-auto px-md py-md flex flex-col gap-lg">
        {/* Top Back Navigation */}
        <header className="flex items-center">
          <Link
            to="/login"
            aria-label="Back to login"
            className="inline-flex items-center justify-center w-[44px] h-[44px] rounded-md bg-surface text-on-surface border border-border hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors duration-state-change"
          >
            <ArrowLeft className="w-6 h-6" aria-hidden="true" />
          </Link>
        </header>

        {/* OTP Entry Card */}
        <section className="flex flex-col gap-lg">
          <div className="flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg text-on-surface">Check your email</h1>
            <p className="font-body text-body-lg text-muted text-pretty">
              We sent a 6-digit code to{' '}
              <span className="text-on-surface font-medium break-all">{pendingEmail}</span>{' '}
              <Link
                to="/login"
                className="inline-flex items-center min-h-[44px] px-xs text-primary font-label text-label-md hover:underline"
              >
                Change email
              </Link>
            </p>
          </div>

          <div className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-lg">
            <form className="flex flex-col gap-md" onSubmit={handleVerify}>
              <div className="flex flex-col gap-xs">
                <label htmlFor="user-otp-0" className="font-label text-label-md text-on-surface">
                  6-digit verification code
                </label>
                <OtpInput
                  id="user-otp-0"
                  value={otp}
                  onChange={(val) => {
                    setOtp(val);
                    if (errorMessage) setErrorMessage('');
                  }}
                  disabled={verifying}
                  hasError={Boolean(errorMessage)}
                />
              </div>

              <button
                type="submit"
                disabled={verifying}
                className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <span className="font-label text-label-lg">
                  {verifying ? 'Verifying...' : 'Verify'}
                </span>
              </button>
            </form>

            {(verifying || resending) && (
              <AuthCardSkeleton label={verifying ? 'Signing you in…' : 'Sending new code…'} />
            )}

            {/* Resend timer */}
            <div className="flex items-center justify-center gap-xs pt-xs border-t border-border">
              <span className="font-body text-body-md text-muted">Didn&apos;t get it?</span>
              {seconds > 0 ? (
                <span className="font-label text-label-md text-on-surface tabular-nums">
                  Resend in 0:{String(seconds).padStart(2, '0')}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resending}
                  className="inline-flex items-center min-h-[44px] px-xs text-primary font-label text-label-md hover:underline disabled:opacity-50"
                >
                  {resending ? 'Sending...' : 'Resend'}
                </button>
              )}
            </div>
          </div>

          <AlertBanner variant="success" message={infoMessage} />
          <AlertBanner variant="error" title="Verification error" message={errorMessage} />
        </section>
      </main>
      <Footer compact />
    </div>
  );
}
