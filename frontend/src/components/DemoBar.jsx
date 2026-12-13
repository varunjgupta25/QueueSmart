import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BellRing, ChevronDown, ChevronUp, Layers } from 'lucide-react';
import { useQueue } from '../context/QueueContext';

const SCREENS = [
  { group: 'Customer', label: '1. Login', path: '/login' },
  { group: 'Customer', label: '2. OTP', path: '/otp' },
  { group: 'Customer', label: '2b. QR Lens', path: '/qr-scanner' },
  { group: 'Customer', label: '3. Services', path: '/services' },
  { group: 'Customer', label: '4. Check-in', path: '/check-in' },
  { group: 'Customer', label: '5. Live Token', path: '/token' },
  { group: 'Customer', label: '6. Called', path: '/called' },
  { group: 'Staff / Org', label: '7. Staff Login', path: '/staff/login' },
  { group: 'Staff / Org', label: '8. Counter', path: '/staff/counter' },
  { group: 'Staff / Org', label: '9. Dashboard', path: '/staff/dashboard' },
  { group: 'Staff / Org', label: '10. Entrance QR', path: '/staff/qr' },
];

export function DemoBar() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { triggerCustomerCalled } = useQueue();

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-xs">
      {open && (
        <div className="w-80 bg-surface border border-border rounded-lg shadow-lg p-md flex flex-col gap-sm">
          <div className="flex items-center justify-between border-b border-border pb-xs">
            <span className="font-label text-label-md text-on-surface">
              QueueSmart Screen Switcher
            </span>
            <button
              type="button"
              onClick={() => {
                triggerCustomerCalled();
                navigate('/called');
                setOpen(false);
              }}
              className="inline-flex items-center gap-xs px-xs py-1 rounded-sm bg-success/10 text-success font-label text-body-md hover:bg-success/20 transition-colors"
            >
              <BellRing className="w-3.5 h-3.5" />
              <span>Trigger Turn</span>
            </button>
          </div>

          {['Customer', 'Staff / Org'].map((group) => (
            <div key={group} className="flex flex-col gap-xs">
              <span className="font-label text-body-md text-muted">{group}</span>
              <div className="flex flex-wrap gap-1.5">
                {SCREENS.filter((s) => s.group === group).map((screen) => {
                  const active = pathname === screen.path;
                  return (
                    <button
                      key={screen.path}
                      type="button"
                      onClick={() => {
                        navigate(screen.path);
                        setOpen(false);
                      }}
                      className={`px-sm py-1 rounded-full font-label text-body-md border transition-colors ${
                        active
                          ? 'bg-primary text-on-primary border-primary'
                          : 'bg-background text-on-surface border-border hover:border-primary'
                      }`}
                    >
                      {screen.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-xs h-10 px-md rounded-full bg-on-surface text-surface shadow-md hover:opacity-95 transition-opacity font-label text-label-md"
        aria-expanded={open}
        aria-label="Toggle screen switcher"
      >
        <Layers className="w-4 h-4" aria-hidden="true" />
        <span>Screens</span>
        {open ? (
          <ChevronDown className="w-4 h-4" aria-hidden="true" />
        ) : (
          <ChevronUp className="w-4 h-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
