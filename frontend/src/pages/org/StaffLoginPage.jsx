import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandMark } from '../../components/BrandMark';
import { useQueue } from '../../context/QueueContext';

export function StaffLoginPage() {
  const { branches, staffUser, setStaffUser, setSelectedBranchId } = useQueue();
  const [email, setEmail] = useState(staffUser.email);
  const [password, setPassword] = useState('••••••••••');
  const [branchId, setBranchId] = useState(staffUser.branchId);
  const [forgotSent, setForgotSent] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = (e) => {
    e.preventDefault();
    const localName = (email.split('@')[0] || 'Priya Sharma')
      .split(/[._-]/)
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join(' ');
    setStaffUser((prev) => ({
      ...prev,
      email: email || prev.email,
      name: localName || prev.name,
      branchId,
      signedIn: true,
    }));
    setSelectedBranchId(branchId);
    navigate('/staff/counter');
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
              Manage counter flow, verify branch check-ins within 50 m, and keep wait times
              predictable for every visitor.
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
              Customer app &rarr;
            </Link>
          </div>
        </section>

        {/* Right Half: Staff Sign In Card */}
        <section
          aria-label="Staff sign in form"
          className="bg-background p-2xl flex items-center justify-center"
        >
          <div className="w-full max-w-md bg-surface border border-border rounded-lg p-xl shadow-sm flex flex-col gap-lg">
            <header className="flex flex-col gap-xs">
              <h2 className="font-headline text-headline-lg text-on-surface">Staff sign in</h2>
              <p className="font-body text-body-md text-muted">
                Sign in to open your counter or manager dashboard.
              </p>
            </header>

            <form className="flex flex-col gap-md" onSubmit={handleSubmit}>
              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-on-surface">Work email</span>
                <input
                  type="email"
                  autoComplete="email"
                  placeholder="priya.sharma@hdfcbank.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="h-[48px] w-full px-md rounded-md bg-surface border border-border text-body-lg text-on-surface placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-on-surface">Password</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="h-[48px] w-full px-md rounded-md bg-surface border border-border text-body-lg text-on-surface placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-on-surface">Branch</span>
                <select
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  className="h-[48px] w-full px-md rounded-md bg-surface border border-border text-body-lg text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                >
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-center justify-between gap-sm">
                <Link
                  to="/staff/dashboard"
                  className="inline-flex items-center min-h-[44px] text-muted hover:text-primary font-label text-label-md"
                >
                  Open manager view
                </Link>
                <button
                  type="button"
                  onClick={() => setForgotSent(true)}
                  className="inline-flex items-center min-h-[44px] text-primary hover:underline font-label text-label-md"
                >
                  Forgot password?
                </button>
              </div>

              {forgotSent && (
                <p
                  role="status"
                  className="p-sm rounded-md bg-primary-soft border border-primary/20 font-body text-body-md text-on-surface"
                >
                  Password reset instructions sent to {email || 'your work email'}.
                </p>
              )}

              <button
                type="submit"
                className="inline-flex items-center justify-center w-full h-[44px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change"
              >
                <span className="font-label text-label-lg">Sign in</span>
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
