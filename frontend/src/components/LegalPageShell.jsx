import { ArrowLeft } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandMark } from './BrandMark';
import { Footer } from './Footer';

export function LegalPageShell({
  title,
  effectiveDate = 'December 27, 2026',
  subtitle = '',
  children,
}) {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      <header className="bg-surface border-b border-border px-md sm:px-xl py-sm">
        <div className="w-full max-w-3xl mx-auto flex items-center justify-between gap-md">
          <Link to="/login" className="inline-flex items-center gap-sm min-w-0">
            <div
              className="w-8 h-8 rounded-sm bg-primary flex items-center justify-center text-on-primary shrink-0"
              aria-hidden="true"
            >
              <BrandMark size={18} />
            </div>
            <span className="font-headline text-title-md text-on-surface truncate">QueueSmart</span>
          </Link>

          <button
            type="button"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/login'))}
            className="inline-flex items-center gap-xs h-[40px] px-md rounded-md bg-surface border border-border text-on-surface font-label text-label-md hover:bg-background"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back</span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-md sm:px-xl py-xl flex flex-col gap-lg">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg text-on-surface">{title}</h1>
          {subtitle ? (
            <p className="font-body text-body-md text-muted">{subtitle}</p>
          ) : effectiveDate ? (
            <p className="font-body text-body-md text-muted">
              Effective date: <time dateTime="2026-12-27">{effectiveDate}</time>
            </p>
          ) : null}
        </div>

        <article className="bg-surface border border-border rounded-lg p-lg sm:p-xl shadow-sm flex flex-col gap-lg">
          {children}
        </article>
      </main>

      <Footer />
    </div>
  );
}
