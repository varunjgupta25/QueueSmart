import { useNavigate } from 'react-router-dom';
import { Clock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { Navbar } from '../../components/Navbar';

export function UserHomePage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <div className="min-h-screen w-full max-w-[390px] mx-auto flex flex-col">
        <Navbar user={user} onLogout={handleLogout} subtitle="QueueSmart" />

        <main className="flex-1 px-md py-lg flex flex-col gap-lg">
          <section aria-label="Customer account status">
            <div className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md">
              <div className="flex items-center gap-sm">
                <div
                  className="w-11 h-11 rounded-md bg-primary-soft text-primary flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <h1 className="font-headline text-headline-md text-on-surface">
                    Welcome to QueueSmart
                  </h1>
                  <p className="font-body text-body-md text-muted truncate">{user?.email}</p>
                </div>
              </div>

              <dl className="divide-y divide-border border-t border-border pt-xs">
                <div className="flex items-center justify-between py-sm">
                  <dt className="font-body text-body-md text-muted">Role</dt>
                  <dd className="font-label text-label-md text-on-surface capitalize">
                    {user?.role}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-sm">
                  <dt className="font-body text-body-md text-muted">Strikes</dt>
                  <dd className="font-label text-label-md text-on-surface tabular-nums">
                    {user?.strikes ?? 0}
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          <section aria-label="Phase 1 placeholder notice">
            <div className="bg-primary-soft border border-primary/20 rounded-lg p-md flex items-start gap-sm">
              <Clock className="w-5 h-5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex flex-col gap-xs">
                <p className="font-label text-label-md text-on-surface">
                  Customer home (Phase 1)
                </p>
                <p className="font-body text-body-md text-on-surface text-pretty">
                  Authentication and route protection are active. Branch selection, QR check-in, and
                  live queue tokens will be connected in the next phase.
                </p>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
