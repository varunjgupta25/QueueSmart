import { Link } from 'react-router-dom';
import teamLogo from '../assets/team-code-it-logo.jpg';
import { LegalPageShell } from '../components/LegalPageShell';

export function AboutPage() {
  return (
    <LegalPageShell
      title="About QueueSmart"
      effectiveDate={null}
      subtitle="Built by Team Code.it"
    >
      <section className="flex flex-col sm:flex-row items-center sm:items-start gap-lg pb-md border-b border-border">
        <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-xl overflow-hidden border border-border bg-on-surface shrink-0 shadow-sm">
          <img
            src={teamLogo}
            alt="Team Code.it logo"
            className="w-full h-full object-cover"
          />
        </div>

        <div className="flex flex-col gap-sm text-center sm:text-left">
          <h2 className="font-title text-title-lg text-on-surface">Team Code.it</h2>
          <p className="font-body text-body-md text-muted leading-relaxed">
            <strong>Team Code.it</strong> builds practical, lightweight software designed to remove
            unnecessary waiting and physical crowding in everyday public and commercial services.
          </p>
          <p className="font-body text-body-md text-muted leading-relaxed">
            <strong>QueueSmart</strong> is our verified virtual-queue platform that helps banks,
            clinics, offices, and other service providers manage counters cleanly with rotating{' '}
            <code>QS1:</code> QR codes, on-site 25m geofence checks, and live wait-time updates.
          </p>
        </div>
      </section>

      <section className="flex flex-col gap-sm">
        <h2 className="font-title text-title-md text-on-surface">Platform Notice</h2>
        <p className="font-body text-body-md text-muted leading-relaxed">
          QueueSmart is strictly a queue-management software platform — it is{' '}
          <strong>not a bank, financial institution, or underlying service provider</strong>. Each
          participating branch configures and operates its own services, counters, and customer
          queues independently.
        </p>
      </section>

      <section className="flex flex-col gap-sm">
        <h2 className="font-title text-title-md text-on-surface">Privacy-First by Design</h2>
        <ul className="list-disc pl-5 flex flex-col gap-xs font-body text-body-md text-muted">
          <li>Camera scanning happens strictly on your device — no video or images are uploaded.</li>
          <li>Location coordinates are checked only to confirm your 25m branch check-in radius.</li>
          <li>Essential browser storage only — no advertising or cross-site tracking cookies.</li>
        </ul>
      </section>

      <div className="pt-sm border-t border-border flex flex-wrap gap-md text-body-md">
        <Link to="/contact" className="text-primary font-label hover:underline">
          Contact Team Code.it
        </Link>
        <Link to="/privacy" className="text-primary font-label hover:underline">
          Privacy Policy
        </Link>
        <Link to="/terms" className="text-primary font-label hover:underline">
          Terms of Service
        </Link>
      </div>
    </LegalPageShell>
  );
}
