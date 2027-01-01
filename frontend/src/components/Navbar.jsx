import { LogOut } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { BrandMark } from './BrandMark';

const ROLE_LABELS = {
  super_admin: 'Super Admin',
  manager: 'Manager',
  staff: 'Staff',
  user: 'Customer',
};

export function Navbar({
  user,
  onLogout,
  subtitle = 'QueueSmart',
  desktop = false,
  navLinks = [],
}) {
  const displayName = user?.display_name || user?.full_name;
  const roleLabel = ROLE_LABELS[user?.role] || user?.role;

  return (
    <header
      className={`bg-surface border-b border-border ${
        desktop ? 'px-xl py-md' : 'px-md py-sm'
      } flex flex-wrap items-center justify-between gap-sm`}
    >
      <div className="flex flex-wrap items-center gap-md min-w-0">
        <div className="flex items-center gap-sm min-w-0">
          <div
            className={`${
              desktop ? 'w-9 h-9 rounded-md' : 'w-8 h-8 rounded-sm'
            } bg-primary flex items-center justify-center text-on-primary shrink-0`}
            aria-hidden="true"
          >
            <BrandMark size={desktop ? 20 : 18} />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-label text-label-lg text-on-surface truncate">
              {subtitle}
            </span>
            {user?.email && (
              <span className="font-body text-body-md text-muted truncate">
                {displayName ? `${displayName} · ${user.email}` : user.email}
              </span>
            )}
          </div>
        </div>

        {navLinks.length > 0 && (
          <nav aria-label="Portal navigation" className="flex items-center gap-xs">
            {navLinks.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `inline-flex items-center h-[38px] px-md rounded-md font-label text-label-md transition-colors duration-state-change whitespace-nowrap ${
                    isActive
                      ? 'bg-primary-soft text-primary'
                      : 'text-muted hover:text-on-surface hover:bg-background'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-sm shrink-0">
        {user?.is_demo && (
          <span
            role="status"
            className="inline-flex items-center px-sm py-xs rounded-full bg-warning/15 border border-warning/40 text-warning font-label text-xs"
          >
            Demo Sandbox ({user.org_id || 'demo-branch'})
          </span>
        )}
        {roleLabel && (
          <span className="inline-flex items-center px-sm py-xs rounded-full bg-primary-soft text-primary font-label text-label-md">
            {roleLabel}
          </span>
        )}
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center justify-center gap-xs h-[40px] px-md rounded-md bg-surface text-on-surface border border-border hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors duration-state-change"
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
          <span className="font-label text-label-md">Log out</span>
        </button>
      </div>
    </header>
  );
}
