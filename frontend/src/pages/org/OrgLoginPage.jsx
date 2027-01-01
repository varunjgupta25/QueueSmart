import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { demoStaffLogin, getPublicConfig, requestOtp, verifyOtp } from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { consumeSessionExpiredMessage } from '../../api/http';
import { useAuth } from '../../auth/AuthContext';
import { getRoleHomePath, isStaffPortalRole } from '../../auth/ProtectedRoute';
import { AlertBanner } from '../../components/AlertBanner';
import { BrandMark } from '../../components/BrandMark';
import { Footer } from '../../components/Footer';
import { OtpInput } from '../../components/OtpInput';
import { AuthCardSkeleton } from '../../components/Skeletons';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function formatStaffAuthError(err, fallback) {
  if (err?.status === 403 && !err?.code) {
    return 'Access denied: this email is not on the admin-approved staff allowlist.';
  }
  if (err?.status === 403 && err?.code === 'REQUEST_FAILED') {
    return 'Access denied: this email is not on the admin-approved staff allowlist.';
  }
  return getErrorMessage(err, fallback);
}

export function OrgLoginPage() {
  const { isAuthenticated, user, login } = useAuth();
  const [step, setStep] = useState('email'); // 'email' | 'otp'
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [publicConfig, setPublicConfig] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [infoMessage, setInfoMessage] = useState(() => consumeSessionExpiredMessage());
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    getPublicConfig()
      .then((cfg) => {
        if (active) setPublicConfig(cfg);
      })
      .catch(() => {
        // Ignore if public config endpoint is unreachable
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (seconds <= 0) return undefined;
    const timer = setInterval(() => {
      setSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [seconds]);

  if (isAuthenticated && isStaffPortalRole(user?.role)) {
    return <Navigate to={getRoleHomePath(user?.role, user)} replace />;
  }

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    if (submitting || demoLoading) return;

    const trimmed = email.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setErrorMessage('Please enter a valid work email address.');
      return;
    }

    setSubmitting(true);
    setErrorMessage('');
    setInfoMessage('');
    try {
      await requestOtp(trimmed, { portal: 'staff' });
      setEmail(trimmed);
      setOtp('');
      setSeconds(30);
      setStep('otp');
    } catch (err) {
      setErrorMessage(formatStaffAuthError(err, 'Unable to send OTP. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (submitting || demoLoading) return;

    if (otp.length < 6) {
      setErrorMessage('Please enter all 6 digits from your work email.');
      return;
    }

    setSubmitting(true);
    setErrorMessage('');
    setInfoMessage('');
    try {
      const result = await verifyOtp(email, otp, { portal: 'staff' });
      if (!isStaffPortalRole(result.user.role)) {
        setErrorMessage(
          'Access denied: this email is not on the admin-approved staff allowlist.'
        );
        setOtp('');
        return;
      }

      login(result);
      navigate(getRoleHomePath(result.user.role, result.user), { replace: true });
    } catch (err) {
      setErrorMessage(formatStaffAuthError(err, 'Invalid OTP. Please try again.'));
      setOtp('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (resending || seconds > 0 || demoLoading) return;
    setResending(true);
    setErrorMessage('');
    setInfoMessage('');
    try {
      await requestOtp(email, { portal: 'staff' });
      setSeconds(30);
      setOtp('');
      setInfoMessage(`A new 6-digit code was sent to ${email}.`);
    } catch (err) {
      setErrorMessage(formatStaffAuthError(err, 'Could not resend OTP.'));
    } finally {
      setResending(false);
    }
  };

  const handleDemoSandboxLogin = async () => {
    if (demoLoading || submitting) return;
    setDemoLoading(true);
    setErrorMessage('');
    setInfoMessage('');
    try {
      const result = await demoStaffLogin();
      login(result);
      navigate(getRoleHomePath(result.user?.role, result.user), { replace: true });
    } catch (err) {
      setErrorMessage(
        formatStaffAuthError(err, 'Could not start evaluator demo sandbox right now.')
      );
    } finally {
      setDemoLoading(false);
    }
  };

  const handleChangeEmail = () => {
    setStep('email');
    setOtp('');
    setSeconds(0);
    setErrorMessage('');
    setInfoMessage('');
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <main className="min-h-screen w-full grid grid-cols-1 lg:grid-cols-2">
        {/* Left Half: Brand Panel */}
        <section
          aria-label="QueueSmart brand"
          className="relative overflow-hidden bg-primary text-on-primary p-2xl flex flex-col justify-between"
        >
          <div className="relative z-10 flex items-center gap-sm">
            <div
              className="w-11 h-11 rounded-md bg-surface text-primary flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <BrandMark size={24} />
            </div>
            <span className="font-headline text-headline-md text-on-primary">QueueSmart</span>
          </div>

          <div className="relative z-10 max-w-lg flex flex-col gap-md mt-xl mb-auto py-lg">
            <h1 className="font-display text-display-lg text-on-primary text-balance">
              Run your queue, not the crowd
            </h1>
            <p className="font-body text-body-lg text-on-primary/90 text-pretty">
              Queue management software for banks, clinics, offices, and service providers &mdash;
              verify check-ins within 25 m and keep wait times predictable.
            </p>
          </div>

          <div className="h-[260px] pointer-events-none" aria-hidden="true">
            <div className="diag-queue-stage">
              {[0, 1, 2, 3, 4, 5, 6].map((idx) => (
                <div key={idx} className="diag-person">
                  <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <circle cx="24" cy="14" r="8" fill="#FFFFFF" />
                    <path
                      d="M8 42C8 32.0589 15.1634 25 24 25C32.8366 25 40 32.0589 40 42V44C40 45.1046 39.1046 46 38 46H10C8.89543 46 8 45.1046 8 44V42Z"
                      fill="#FFFFFF"
                    />
                  </svg>
                </div>
              ))}
            </div>
          </div>

          <div className="relative z-10 flex items-center justify-between gap-md">
            <p className="font-body text-body-md text-on-primary/80">
              QueueSmart Organization Portal
            </p>
            <Link
              to="/login"
              className="font-label text-label-md text-on-primary/90 hover:underline"
            >
              Customer login &rarr;
            </Link>
          </div>
        </section>

        {/* Right Half: Staff Sign In Card */}
        <section
          aria-label="Staff sign in form"
          className="bg-background p-lg sm:p-2xl flex items-center justify-center"
        >
          <div className="w-full max-w-md bg-surface border border-border rounded-lg p-xl shadow-sm flex flex-col gap-lg">
            <header className="flex flex-col gap-xs">
              <h2 className="font-headline text-headline-lg text-on-surface">
                {step === 'email' ? 'Staff sign in' : 'Check your work email'}
              </h2>
              <p className="font-body text-body-md text-muted">
                {step === 'email'
                  ? 'Sign in with your staff email to receive a 6-digit verification code.'
                  : `We sent a 6-digit code to ${email}`}
              </p>
              <p className="inline-flex items-center gap-1.5 font-body text-xs text-muted bg-background border border-border rounded-md px-sm py-xs">
                <ShieldAlert className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                <span>Staff access is restricted to admin-approved emails.</span>
              </p>
            </header>

            {step === 'email' ? (
              <form className="flex flex-col gap-md" onSubmit={handleRequestOtp} noValidate>
                <label className="flex flex-col gap-xs">
                  <span className="font-label text-label-md text-on-surface">Work email</span>
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    inputMode="email"
                    placeholder="staff@organization.com"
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
                {submitting && <AuthCardSkeleton label="Sending work email code…" />}
              </form>
            ) : (
              <form className="flex flex-col gap-md" onSubmit={handleVerifyOtp}>
                <div className="flex flex-col gap-xs">
                  <div className="flex items-center justify-between gap-xs">
                    <label htmlFor="org-otp-0" className="font-label text-label-md text-on-surface">
                      6-digit verification code
                    </label>
                    <button
                      type="button"
                      onClick={handleChangeEmail}
                      className="font-label text-label-md text-primary hover:underline"
                    >
                      Change email
                    </button>
                  </div>
                  <OtpInput
                    id="org-otp-0"
                    value={otp}
                    onChange={(val) => {
                      setOtp(val);
                      if (errorMessage) setErrorMessage('');
                    }}
                    disabled={submitting}
                    hasError={Boolean(errorMessage)}
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <span className="font-label text-label-lg">
                    {submitting ? 'Verifying...' : 'Verify'}
                  </span>
                </button>

                {(submitting || resending) && (
                  <AuthCardSkeleton label={submitting ? 'Verifying staff access…' : 'Sending new code…'} />
                )}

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
              </form>
            )}

            <AlertBanner variant="info" message={infoMessage} />
            <AlertBanner variant="error" title="Staff sign-in error" message={errorMessage} />

            {publicConfig?.demo_staff_enabled && (
              <details className="rounded-md border border-border bg-background p-sm">
                <summary className="cursor-pointer select-none font-label text-label-md text-on-surface">
                  Evaluator Access
                </summary>
                <div className="mt-xs flex flex-col gap-xs font-body text-xs text-muted">
                  <p>
                    Explore the staff portal inside an isolated demo branch (
                    <code>{publicConfig.demo_staff_org_id || 'demo-branch'}</code>). Actions stay
                    separate from production branches and admin settings.
                  </p>
                  {publicConfig.demo_staff_email && (
                    <p>
                      Sandbox email: <code>{publicConfig.demo_staff_email}</code>
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={handleDemoSandboxLogin}
                    disabled={demoLoading || submitting}
                    className="mt-xs inline-flex items-center justify-center h-[38px] px-md rounded-md border border-primary text-primary bg-surface font-label text-xs hover:bg-primary-soft disabled:opacity-60"
                  >
                    {demoLoading ? 'Opening Demo Sandbox…' : 'Enter Demo Sandbox'}
                  </button>
                </div>
              </details>
            )}

            <Footer compact className="bg-transparent px-0 pt-sm pb-0" />
          </div>
        </section>
      </main>
    </div>
  );
}
