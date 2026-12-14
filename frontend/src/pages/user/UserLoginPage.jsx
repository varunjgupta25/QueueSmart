import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandMark } from '../../components/BrandMark';
import { useQueue } from '../../context/QueueContext';

export function UserLoginPage() {
  const { customerEmail, loginCustomer } = useQueue();
  const [email, setEmail] = useState(customerEmail === 'name@email.com' ? '' : customerEmail);
  const navigate = useNavigate();

  const handleSubmit = (e) => {
    e.preventDefault();
    loginCustomer(email || 'name@email.com');
    navigate('/otp');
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
          </header>

          {/* Login Card */}
          <section aria-label="Sign in with email">
            <div className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-lg">
              <form className="flex flex-col gap-md" onSubmit={handleSubmit}>
                <label className="flex flex-col gap-xs">
                  <span className="font-label text-label-md text-on-surface">Email address</span>
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    inputMode="email"
                    placeholder="name@email.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="h-[48px] w-full px-md rounded-md bg-surface border border-border text-body-lg text-on-surface placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                  />
                </label>

                <button
                  type="submit"
                  className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change"
                >
                  <span className="font-label text-label-lg">Send code</span>
                </button>
              </form>

              <p className="font-body text-body-md text-muted text-pretty">
                We&apos;ll email you a 6-digit code. No password, no phone number needed.
              </p>
            </div>
          </section>
        </div>

        {/* Staff Footer Link */}
        <footer className="pt-xl pb-md text-center">
          <Link
            to="/staff/login"
            className="inline-flex items-center justify-center min-h-[44px] px-md text-primary hover:underline rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="font-label text-label-md">Staff? Sign in here</span>
          </Link>
        </footer>
      </main>
    </div>
  );
}
