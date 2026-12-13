import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { useQueue } from '../../context/QueueContext';

export function UserOtpPage() {
  const { customerEmail, setIsCustomerVerified } = useQueue();
  const [digits, setDigits] = useState(['4', '8', '2', '9', '1', '5']);
  const [seconds, setSeconds] = useState(30);
  const [error, setError] = useState(false);
  const [resentNotice, setResentNotice] = useState(false);
  const inputRefs = useRef([]);
  const navigate = useNavigate();

  useEffect(() => {
    if (seconds <= 0) return undefined;
    const timer = setInterval(() => {
      setSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [seconds]);

  const handleDigitChange = (index, value) => {
    const clean = value.replace(/\D/g, '').slice(-1);
    const next = [...digits];
    next[index] = clean;
    setDigits(next);
    if (error) setError(false);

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
    setError(false);
    const focusIdx = Math.min(5, pasted.length);
    inputRefs.current[focusIdx]?.focus();
  };

  const handleVerify = (e) => {
    e.preventDefault();
    const code = digits.join('');
    if (code.length < 6 || code === '000000') {
      setError(true);
      return;
    }
    setIsCustomerVerified(true);
    navigate('/qr-scanner');
  };

  const handleResend = () => {
    setSeconds(30);
    setResentNotice(true);
    setError(false);
    setDigits(['4', '8', '2', '9', '1', '5']);
    setTimeout(() => setResentNotice(false), 3000);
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
                <div className="flex items-center justify-between gap-xs">
                  <label htmlFor="otp-1" className="font-label text-label-md text-on-surface">
                    6-digit verification code
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setDigits(['0', '0', '0', '0', '0', '0']);
                      setError(true);
                    }}
                    className="font-body text-body-md text-muted hover:text-danger transition-colors"
                  >
                    Test error
                  </button>
                </div>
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
                      aria-label={`Digit ${idx + 1}`}
                      onChange={(e) => handleDigitChange(idx, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(idx, e)}
                      className={`h-[48px] w-full text-center rounded-md bg-surface font-headline text-title-md text-on-surface tabular-nums focus:outline-none ${
                        error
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
                className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change"
              >
                <span className="font-label text-label-lg">Verify</span>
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
                  className="inline-flex items-center min-h-[44px] px-xs text-primary font-label text-label-md hover:underline"
                >
                  Resend code
                </button>
              )}
            </div>
          </div>

          {/* Wrong-code error state */}
          {error && (
            <div
              role="alert"
              className="bg-surface border border-danger rounded-lg p-md flex items-start gap-sm"
            >
              <AlertCircle className="w-6 h-6 text-danger shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex flex-col gap-xs">
                <p className="font-label text-label-md text-danger">
                  Incorrect verification code
                </p>
                <p className="font-body text-body-md text-on-surface">
                  That 6-digit code doesn&apos;t match. Please check your email and try again (demo code: 482915).
                </p>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
