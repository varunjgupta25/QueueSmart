import { useNavigate } from 'react-router-dom';
import { LayoutDashboard, Monitor, QrCode, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { Navbar } from '../../components/Navbar';

export function OrgDashboardPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/org/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart Organization Portal" desktop />

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-xl py-xl flex flex-col gap-lg">
        <header className="flex flex-wrap items-center justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg text-on-surface">
              Organization Dashboard
            </h1>
            <p className="font-body text-body-md text-muted">
              Phase 1 staff portal placeholder. Protected by staff role verification.
            </p>
          </div>
          <span className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-surface border border-success/40 text-success font-label text-label-md">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>Authenticated as staff</span>
          </span>
        </header>

        <section
          aria-label="Staff session overview"
          className="grid grid-cols-1 md:grid-cols-3 gap-lg"
        >
          <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-sm">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-md text-muted">Signed-in staff</span>
              <LayoutDashboard className="w-5 h-5 text-primary" aria-hidden="true" />
            </div>
            <p className="font-title text-title-md text-on-surface break-all">{user?.email}</p>
            <p className="font-body text-body-md text-muted">
              Role: <span className="font-label text-on-surface">{user?.role}</span> · Strikes:{' '}
              <span className="font-label text-on-surface tabular-nums">{user?.strikes ?? 0}</span>
            </p>
          </article>

          <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-sm">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-md text-muted">Counter controls</span>
              <Monitor className="w-5 h-5 text-primary" aria-hidden="true" />
            </div>
            <p className="font-title text-title-md text-on-surface">Coming in Phase 2</p>
            <p className="font-body text-body-md text-muted">
              Live call-next, skip, and counter queue controls will connect here.
            </p>
          </article>

          <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-sm">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-md text-muted">Entrance QR kiosk</span>
              <QrCode className="w-5 h-5 text-primary" aria-hidden="true" />
            </div>
            <p className="font-title text-title-md text-on-surface">Coming in Phase 2</p>
            <p className="font-body text-body-md text-muted">
              Rotating branch entrance QR tokens and live metrics will connect here.
            </p>
          </article>
        </section>
      </main>
    </div>
  );
}
