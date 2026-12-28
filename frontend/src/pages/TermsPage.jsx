import { Link } from 'react-router-dom';
import { LegalPageShell } from '../components/LegalPageShell';
import { SUPPORT_EMAIL } from '../config';

export function TermsPage() {
  return (
    <LegalPageShell title="Terms of Service" effectiveDate="December 27, 2026">
      <p className="font-body text-body-lg text-on-surface text-pretty">
        QueueSmart is a queue management software platform used by participating organizations (such
        as banks, clinics, government offices, and other service centers) to help reduce waiting
        lines. <strong>QueueSmart is not a bank, financial institution, or underlying service
        provider.</strong> By accessing or using QueueSmart, you agree to these Terms of Service.
      </p>

      <section className="flex flex-col gap-xs">
        <h2 className="font-title text-title-md text-on-surface">1. Fair Use &amp; Check-In Integrity</h2>
        <ul className="list-disc pl-lg flex flex-col gap-xs font-body text-body-md text-on-surface">
          <li>
            You must be physically present at the participating branch or service center (within the
            active 25m geofence) to scan the entrance QR and join a queue.
          </li>
          <li>
            GPS spoofing, mock location injection, automated bots, or attempts to bypass geofence or
            OTP rate limits are strictly prohibited.
          </li>
          <li>
            Do not screenshot, share, forward, or replay rotating <code>QS1:</code> entrance QR
            codes. Single-use nonces reject replayed codes.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-xs">
        <h2 className="font-title text-title-md text-on-surface">
          2. Queue Tokens &amp; Branch Operations
        </h2>
        <ul className="list-disc pl-lg flex flex-col gap-xs font-body text-body-md text-on-surface">
          <li>Customers may hold one active queue token at a time.</li>
          <li>
            When your token is called to a counter, you must arrive within the branch grace window
            (2 minutes) or staff / automatic no-show handling may mark your token as skipped.
          </li>
          <li>
            Estimated wait times are dynamic approximations based on recent service durations and
            open counters; they are not guaranteed service times.
          </li>
          <li>
            <strong>Organization responsibility:</strong> Each participating branch or organization
            is solely responsible for its own services, counter availability, wait times, queue
            priorities, and staff decisions. QueueSmart provides only the digital queueing software.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-xs">
        <h2 className="font-title text-title-md text-on-surface">
          3. Disclaimer &amp; Limitation of Liability
        </h2>
        <p className="font-body text-body-md text-on-surface text-pretty">
          QueueSmart is provided on an &ldquo;as-is&rdquo; and &ldquo;as-available&rdquo; basis.
          We do not warrant uninterrupted network, GPS, camera, or email delivery availability. To
          the maximum extent permitted by law, QueueSmart is not liable for indirect, incidental, or
          consequential losses arising from missed turns, branch closures, or connectivity outages.
        </p>
      </section>

      <section className="flex flex-col gap-xs pt-sm border-t border-border">
        <h2 className="font-title text-title-md text-on-surface">4. Contact</h2>
        <p className="font-body text-body-md text-on-surface text-pretty">
          Questions about these Terms can be sent to{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="text-primary font-label hover:underline">
            {SUPPORT_EMAIL}
          </a>
          . Review our{' '}
          <Link to="/privacy" className="text-primary font-label hover:underline">
            Privacy Policy
          </Link>{' '}
          and{' '}
          <Link to="/cookies" className="text-primary font-label hover:underline">
            Cookie Policy
          </Link>
          .
        </p>
      </section>
    </LegalPageShell>
  );
}
