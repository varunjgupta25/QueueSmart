import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { requestOtp, verifyOtp } from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { consumeSessionExpiredMessage } from '../../api/http';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { BrandMark } from '../../components/BrandMark';
import { Footer } from '../../components/Footer';
import { OtpInput } from '../../components/OtpInput';
import { AuthCardSkeleton } from '../../components/Skeletons';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function OrgLoginPage() {
  const { isAuthenticated, user, login } = useAuth();
  const [step, setStep] = useState('email'); // 'email' | 'otp'
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [infoMessage, setInfoMessage] = useState(() => consumeSessionExpiredMessage());
  const navigate = useNavigate();

  useEffect(() => {
    if (seconds <= 0) return undefined;
    const timer = setInterval(() => {
      setSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [seconds]);

  if (isAuthenticated && user?.role === 'staff') {
    return <Navigate to="/org" replace />;
  }

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const trimmed = email.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setErrorMessage('Please enter a valid work email address.');
      return;
    }

    setSubmitting(true);
    setErrorMessage('');
    setInfoMessage('');
    try {
      await requestOtp(trimmed);
      setEmail(trimmed);
      setOtp('');
      setSeconds(30);
      setStep('otp');
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to send OTP. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (submitting) return;

    if (otp.length < 6) {
      setErrorMessage('Please enter all 6 digits from your work email.');
      return;
    }

    setSubmitting(true);
    setErrorMessage('');
    setInfoMessage('');
    try {
      const result = await verifyOtp(email, otp);
      if (result.user.role !== 'staff') {
        setErrorMessage(
          'Access denied: this portal is restricted to staff accounts. Please sign in with a staff email or use the customer login.'
        );
        setOtp('');
        return;
      }

      login(result);
      navigate('/org', { replace: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Invalid OTP. Please try again.'));
      setOtp('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (resending || seconds > 0) return;
    setResending(true);
    setErrorMessage('');
    setInfoMessage('');
    try {
      await requestOtp(email);
      setSeconds(30);
      setOtp('');
      setInfoMessage(`A new 6-digit code was sent to ${email}.`);
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Could not resend OTP.'));
    } finally {
      setResending(false);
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
          className="bg-primary text-on-primary p-2xl flex flex-col justify-between"
        >
          <div className="flex items-center gap-sm">
            <div
              className="w-11 h-11 rounded-md bg-surface text-primary flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <BrandMark size={24} />
            </div>
            <span className="font-headline text-headline-md text-on-primary">QueueSmart</span>
          </div>

          <div className="max-w-lg flex flex-col gap-md my-auto py-2xl">
            <h1 className="font-display text-display-lg text-on-primary text-balance">
              Run your queue, not the crowd
            </h1>
            <p className="font-body text-body-lg text-on-primary/90 text-pretty">
              Queue management software for banks, clinics, offices, and service providers &mdash;
              verify check-ins within 25 m and keep wait times predictable.
            </p>
          </div>

          <div className="flex items-center justify-between gap-md">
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
            <Footer compact className="bg-transparent px-0 pt-sm pb-0" />
          </div>
        </section>
      </main>
    </div>
  );
}
