import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { useQueue } from '../../context/QueueContext';
import { requestOtp, verifyOtp } from '../../api/auth';

const EMPTY_DIGITS = ['', '', '', '', '', ''];

export function UserOtpPage() {
  const { customerEmail, completeCustomerAuth } = useQueue();
  const [digits, setDigits] = useState(EMPTY_DIGITS);
  const [seconds, setSeconds] = useState(30);
  const [errorMessage, setErrorMessage] = useState('');
  const [isLocked, setIsLocked] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [resentNotice, setResentNotice] = useState(false);
  const inputRefs = useRef([]);
  const navigate = useNavigate();

  const hasValidEmail = Boolean(customerEmail && customerEmail !== 'name@email.com');

  useEffect(() => {
    if (seconds <= 0) return undefined;
    const timer = setInterval(() => {
      setSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [seconds]);

  if (!hasValidEmail) {
    return <Navigate to="/login" replace />;
  }

  const handleDigitChange = (index, value) => {
    const clean = value.replace(/\D/g, '').slice(-1);
    const next = [...digits];
    next[index] = clean;
    setDigits(next);
    if (errorMessage && !isLocked) setErrorMessage('');

    if (clean && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    const next = Array.from({ length: 6 }, (_, i) => pasted[i] || '');
    setDigits(next);
    if (!isLocked) setErrorMessage('');
    const focusIdx = Math.min(5, pasted.length);
    inputRefs.current[focusIdx]?.focus();
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    if (verifying || isLocked) return;

    const code = digits.join('');
    if (code.length < 6) {
      setErrorMessage('Please enter all 6 digits from your email.');
      return;
    }

    setVerifying(true);
    setErrorMessage('');
    try {
      const result = await verifyOtp(customerEmail, code);
      completeCustomerAuth(result);
      navigate('/qr-scanner');
    } catch (err) {
      setErrorMessage(err.message || 'Verification failed. Please try again.');
      if (err.code === 'OTP_LOCKED') {
        setIsLocked(true);
      } else {
        setDigits(EMPTY_DIGITS);
        inputRefs.current[0]?.focus();
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (resending || isLocked) return;
    setResending(true);
    setErrorMessage('');
    try {
      await requestOtp(customerEmail);
      setSeconds(30);
      setResentNotice(true);
      setDigits(EMPTY_DIGITS);
      inputRefs.current[0]?.focus();
      setTimeout(() => setResentNotice(false), 3000);
    } catch (err) {
      setErrorMessage(err.message || 'Could not resend verification code.');
      if (err.code === 'OTP_LOCKED') {
        setIsLocked(true);
      }
    } finally {
      setResending(false);
    }
  };

  const hasError = Boolean(errorMessage);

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
            <h1 className="font-headline text-headline-lg text-on-surface">
              Check your email
            </h1>
            <p className="font-body text-body-lg text-muted text-pretty">
              We sent a 6-digit code to{' '}
              <span className="text-on-surface font-medium">{customerEmail}</span>{' '}
              <Link
                to="/login"
                className="inline-flex items-center min-h-[44px] px-xs text-primary font-label text-label-md hover:underline"
              >
                Edit
              </Link>
            </p>
          </div>

          <div className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-lg">
            <form className="flex flex-col gap-md" onSubmit={handleVerify}>
              <div className="flex flex-col gap-xs">
                <label htmlFor="otp-1" className="font-label text-label-md text-on-surface">
                  6-digit verification code
                </label>
                <div className="grid grid-cols-6 gap-xs" onPaste={handlePaste}>
                  {digits.map((digit, idx) => (
                    <input
                      key={idx}
                      id={idx === 0 ? 'otp-1' : undefined}
                      ref={(el) => {
                        inputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      maxLength={1}
                      value={digit}
                      autoFocus={idx === 0}
                      disabled={verifying || isLocked}
                      aria-label={`Digit ${idx + 1}`}
                      onChange={(e) => handleDigitChange(idx, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(idx, e)}
                      className={`h-[48px] w-full text-center rounded-md bg-surface font-headline text-title-md text-on-surface tabular-nums focus:outline-none disabled:opacity-60 ${
                        hasError
                          ? 'border-2 border-danger focus:ring-2 focus:ring-danger/20'
                          : idx === 0
                            ? 'border-2 border-primary ring-2 ring-primary/20'
                            : 'border border-border focus:border-primary focus:ring-2 focus:ring-primary/20'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={verifying || isLocked}
                className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <span className="font-label text-label-lg">
                  {isLocked ? 'Locked for 1 hour' : verifying ? 'Verifying...' : 'Verify'}
                </span>
              </button>
            </form>

            {/* Resend timer */}
            <div className="flex items-center justify-center gap-xs pt-xs border-t border-border">
              <span className="font-body text-body-md text-muted">
                {resentNotice ? 'New code sent!' : "Didn't get it?"}
              </span>
              {seconds > 0 ? (
                <span className="font-label text-label-md text-on-surface tabular-nums">
                  Resend code in 0:{String(seconds).padStart(2, '0')}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resending || isLocked}
                  className="inline-flex items-center min-h-[44px] px-xs text-primary font-label text-label-md hover:underline disabled:opacity-50 disabled:no-underline disabled:cursor-not-allowed"
                >
                  {resending ? 'Sending...' : 'Resend code'}
                </button>
              )}
            </div>
          </div>

          {/* Wrong-code / lockout error state */}
          {hasError && (
            <div
              role="alert"
              className="bg-surface border border-danger rounded-lg p-md flex items-start gap-sm"
            >
              <AlertCircle className="w-6 h-6 text-danger shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex flex-col gap-xs">
                <p className="font-label text-label-md text-danger">
                  {isLocked ? 'Login temporarily locked' : 'Verification error'}
                </p>
                <p className="font-body text-body-md text-on-surface">{errorMessage}</p>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
