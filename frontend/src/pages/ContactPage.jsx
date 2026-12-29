import { Mail } from 'lucide-react';
import { Link } from 'react-router-dom';
import teamLogo from '../assets/team-code-it-logo.jpg';
import { LegalPageShell } from '../components/LegalPageShell';
import { TEAM_EMAIL } from '../config';

export function ContactPage() {
  return (
    <LegalPageShell
      title="Contact Us"
      effectiveDate={null}
      subtitle="Reach Team Code.it"
    >
      <section className="flex flex-col sm:flex-row items-center sm:items-start gap-lg pb-md border-b border-border">
        <div className="w-20 h-20 rounded-xl overflow-hidden border border-border bg-on-surface shrink-0 shadow-sm">
          <img
            src={teamLogo}
            alt="Team Code.it logo"
            className="w-full h-full object-cover"
          />
        </div>

        <div className="flex flex-col gap-sm text-center sm:text-left">
          <h2 className="font-title text-title-md text-on-surface">
            Official Team Code.it Contact
          </h2>
          <p className="font-body text-body-md text-muted leading-relaxed">
            For platform support, privacy or DPDP requests, bug reports, or partnership
            inquiries about QueueSmart, contact Team Code.it directly by email:
          </p>
          <div>
            <a
              href={`mailto:${TEAM_EMAIL}`}
              className="inline-flex items-center gap-xs px-md py-sm rounded-md bg-primary-soft border border-primary/20 text-primary font-label text-label-md hover:underline break-all"
            >
              <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{TEAM_EMAIL}</span>
            </a>
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-sm">
        <h2 className="font-title text-title-md text-on-surface">
          Questions About a Specific Branch or Queue?
        </h2>
        <p className="font-body text-body-md text-muted leading-relaxed">
          <strong>QueueSmart is a queue-management platform — not a bank or financial institution.</strong>{' '}
          Participating organizations (such as banks, clinics, and service centers) manage their own
          counters, queue policies, and customer services directly. For inquiries about a financial
          account or on-site service decision, please reach out to the specific branch you are
          visiting.
        </p>
      </section>

      <div className="pt-sm border-t border-border flex flex-wrap gap-md text-body-md">
        <Link to="/about" className="text-primary font-label hover:underline">
          About QueueSmart
        </Link>
        <Link to="/privacy" className="text-primary font-label hover:underline">
          Privacy Policy
        </Link>
        <Link to="/cookies" className="text-primary font-label hover:underline">
          Cookie Policy
        </Link>
      </div>
    </LegalPageShell>
  );
}
