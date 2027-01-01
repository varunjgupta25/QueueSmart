import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { requestOtp } from '../api';
import { getErrorMessage } from '../api/errorMessages';
import { consumeSessionExpiredMessage } from '../api/http';
import { isProfileComplete, useAuth } from '../auth/AuthContext';
import { isStaffPortalRole } from '../auth/ProtectedRoute';
import { AlertBanner } from '../components/AlertBanner';
import { BrandMark } from '../components/BrandMark';
import { Footer } from '../components/Footer';
import { AuthCardSkeleton } from '../components/Skeletons';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginPage() {
  const { isAuthenticated, user, pendingEmail, setPendingEmail } = useAuth();
  const [email, setEmail] = useState(pendingEmail || '');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [sessionNotice] = useState(() => consumeSessionExpiredMessage());
  const navigate = useNavigate();

  if (isAuthenticated) {
    const target = isStaffPortalRole(user?.role)
      ? '/org'
      : isProfileComplete(user)
        ? '/user'
        : '/user/profile';
    return <Navigate to={target} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const trimmed = email.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }

    setSubmitting(true);
    setErrorMessage('');
    try {
      await requestOtp(trimmed);
      setPendingEmail(trimmed);
      navigate('/verify');
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to send OTP. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <main className="min-h-screen w-full max-w-[390px] mx-auto px-md py-xl flex flex-col justify-between">
        <div className="flex flex-col gap-xl pt-lg">
          {/* Brand Header */}
          <header className="flex flex-col gap-sm">
            <div className="flex items-center gap-sm">
              <div
                className="w-10 h-10 rounded-md bg-primary flex items-center justify-center text-on-primary shrink-0"
                aria-hidden="true"
              >
                <BrandMark size={24} />
              </div>
              <span className="font-headline text-headline-md text-on-surface tracking-tight">
                QueueSmart
              </span>
            </div>
            <h1 className="font-headline text-headline-lg text-on-surface text-balance mt-xs">
              Wait anywhere. Show up on time.
            </h1>
            <p className="font-body text-body-md text-muted text-pretty">
              Virtual queue software for participating banks, clinics, offices, and service centers.
            </p>
          </header>

          {/* Login Card */}
          <section aria-label="Sign in with email">
            <div className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-lg">
              <AlertBanner variant="info" title="Session expired" message={sessionNotice} />

              <form className="flex flex-col gap-md" onSubmit={handleSubmit} noValidate>
                <label className="flex flex-col gap-xs">
                  <span className="font-label text-label-md text-on-surface">Email address</span>
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    inputMode="email"
                    placeholder="name@email.com"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errorMessage) setErrorMessage('');
                    }}
                    disabled={submitting}
                    required
                    className="h-[48px] w-full px-md rounded-md bg-surface border border-border text-body-lg text-on-surface placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none disabled:opacity-60"
                  />
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <span className="font-label text-label-lg">
                    {submitting ? 'Sending OTP...' : 'Send OTP'}
                  </span>
                </button>
              </form>

              {submitting && <AuthCardSkeleton label="Sending verification code…" />}

              <AlertBanner variant="error" title="Could not send OTP" message={errorMessage} />

              <p className="font-body text-body-md text-muted text-pretty">
                We&apos;ll email you a 6-digit code. No password, no phone number needed.
              </p>
            </div>
          </section>
        </div>

        {/* Staff Footer Link */}
        <footer className="pt-xl pb-sm text-center flex flex-col gap-sm">
          <Link
            to="/org/login"
            className="inline-flex items-center justify-center min-h-[44px] px-md text-primary hover:underline rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="font-label text-label-md">Staff? Sign in here</span>
          </Link>
          <Footer compact className="border-t border-border/60 bg-transparent px-0" />
        </footer>
      </main>
    </div>
  );
}
