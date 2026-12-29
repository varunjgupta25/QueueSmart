import { Link } from 'react-router-dom';

export function Footer({ compact = false, className = '' }) {
  return (
    <footer
      className={`w-full border-t border-border bg-surface/60 ${
        compact ? 'px-md py-sm' : 'px-md sm:px-xl py-md'
      } ${className}`}
    >
      <div className="max-w-[1280px] mx-auto flex flex-col items-center gap-1 text-center font-body text-xs text-muted">
        <p className="text-pretty">
          QueueSmart is a queue management platform for banks and service providers — not a bank.
        </p>
        <nav
          aria-label="Legal and support"
          className="flex flex-wrap items-center justify-center gap-x-sm sm:gap-x-md gap-y-0.5"
        >
          <Link to="/about" className="hover:text-on-surface hover:underline py-1">
            About
          </Link>
          <span aria-hidden="true">·</span>
          <Link to="/contact" className="hover:text-on-surface hover:underline py-1">
            Contact
          </Link>
          <span aria-hidden="true">·</span>
          <Link to="/privacy" className="hover:text-on-surface hover:underline py-1">
            Privacy Policy
          </Link>
          <span aria-hidden="true">·</span>
          <Link to="/cookies" className="hover:text-on-surface hover:underline py-1">
            Cookies
          </Link>
          <span aria-hidden="true">·</span>
          <Link to="/terms" className="hover:text-on-surface hover:underline py-1">
            Terms
          </Link>
        </nav>
      </div>
    </footer>
  );
}
