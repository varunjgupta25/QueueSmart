import { Link } from 'react-router-dom';
import { LegalPageShell } from '../components/LegalPageShell';
import { SUPPORT_EMAIL } from '../config';

export function PrivacyPolicyPage() {
  return (
    <LegalPageShell title="Privacy Policy" effectiveDate="December 27, 2026">
      <p className="font-body text-body-lg text-on-surface text-pretty">
        QueueSmart (&ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;us&rdquo;) is a queue management
        software platform that helps participating organizations &mdash; such as banks, clinics,
        government offices, and other service centers &mdash; manage queues and reduce waiting
        lines. <strong>QueueSmart is not a bank, financial institution, or underlying service
        provider.</strong> This Privacy Policy explains what data we collect, why we process it,
        and your rights under India&apos;s Digital Personal Data Protection Act, 2023 (DPDP Act)
        and DPDP Rules, 2025.
      </p>

      <section className="flex flex-col gap-xs">
        <h2 className="font-title text-title-md text-on-surface">1. Data Collected &amp; Purpose</h2>
        <ul className="list-disc pl-lg flex flex-col gap-xs font-body text-body-md text-on-surface">
          <li>
            <strong>Account &amp; authentication details:</strong> Your email address and assigned
            role (customer, staff, or manager) are processed to deliver 6-digit login OTPs, issue
            authentication sessions, and manage access to queue and counter views.
          </li>
          <li>
            <strong>Live GPS coordinates &amp; accuracy:</strong> Your latitude, longitude, and
            reported GPS accuracy are processed strictly at check-in lookup and queue join to verify
            that you are physically within the branch&apos;s 25m geofence radius. QueueSmart does
            not track background location once check-in completes.
          </li>
          <li>
            <strong>Camera access (on-device only):</strong> Camera frames are processed locally on
            your device solely to decode signed <code>QS1:</code> branch entrance QR codes. No
            camera images or video streams are stored or uploaded.
          </li>
          <li>
            <strong>Queue &amp; security records:</strong> Queue token numbers, selected service,
            lifecycle timestamps (<code>joined_at</code>, <code>called_at</code>,{' '}
            <code>completed_at</code>, <code>skipped_at</code>), and short-lived single-use QR
            nonces (<code>qr_nonces</code>) are recorded to display live positions, calculate rolling
            wait-time estimates, and prevent QR replay abuse.
          </li>
          <li>
            <strong>No financial or account data:</strong> QueueSmart does <strong>not</strong>{' '}
            collect, store, or process bank account numbers, card details, PINs, CVVs, or financial
            transaction data &mdash; only the minimum information needed to manage queues and verify
            branch check-ins.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-xs">
        <h2 className="font-title text-title-md text-on-surface">2. Retention &amp; Security</h2>
        <ul className="list-disc pl-lg flex flex-col gap-xs font-body text-body-md text-on-surface">
          <li>All browser-to-server traffic uses HTTPS/TLS in transit.</li>
          <li>
            Entrance QR codes are signed with HMAC-SHA256 (<code>QS1:</code>) and paired with
            short-lived replay protection nonces.
          </li>
          <li>
            We do not sell, rent, or share personal data with advertisers or data brokers.
          </li>
          <li>
            Active queue, OTP, and QR nonce records are deleted or expired once their operational
            purpose is fulfilled, keeping only minimal service metrics and security logs.
          </li>
          <li>
            <strong>No financial or account data:</strong> QueueSmart does <strong>not</strong>{' '}
            collect, store, or process bank account numbers, card details, PINs, CVVs, or financial
            transaction data &mdash; only the minimum information needed to manage queues and verify
            branch check-ins.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-xs">
        <h2 className="font-title text-title-md text-on-surface">
          3. Infrastructure &amp; Service Providers
        </h2>
        <p className="font-body text-body-md text-on-surface text-pretty">
          QueueSmart operates on Firebase / Cloud Firestore (database), Render (API and WebSocket
          hosting), Vercel (web app hosting), and SMTP email transport strictly to run login OTP
          delivery and queue operations.
        </p>
      </section>

      <section className="flex flex-col gap-xs">
        <h2 className="font-title text-title-md text-on-surface">
          4. Your Rights (DPDP Act, 2023)
        </h2>
        <p className="font-body text-body-md text-on-surface text-pretty">
          As a Data Principal in India, you have the right to:
        </p>
        <ul className="list-disc pl-lg flex flex-col gap-xs font-body text-body-md text-on-surface">
          <li>Access a summary of personal data processed and processing activities.</li>
          <li>Request correction, completion, updating, or erasure of your personal data.</li>
          <li>
            Withdraw consent at any time (for example by revoking browser GPS/camera permissions or
            requesting account deletion; without location verification you cannot check into
            geofenced queues).
          </li>
          <li>Grievance redressal and the right to nominate another person to exercise rights.</li>
          <li>
            <strong>No financial or account data:</strong> QueueSmart does <strong>not</strong>{' '}
            collect, store, or process bank account numbers, card details, PINs, CVVs, or financial
            transaction data &mdash; only the minimum information needed to manage queues and verify
            branch check-ins.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-xs pt-sm border-t border-border">
        <h2 className="font-title text-title-md text-on-surface">5. Grievance Officer Contact</h2>
        <p className="font-body text-body-md text-on-surface text-pretty">
          For data access, correction, deletion requests, or privacy grievances, contact our
          Grievance Officer at{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="text-primary font-label hover:underline">
            {SUPPORT_EMAIL}
          </a>
          . See also our{' '}
          <Link to="/cookies" className="text-primary font-label hover:underline">
            Cookie Policy
          </Link>{' '}
          and{' '}
          <Link to="/terms" className="text-primary font-label hover:underline">
            Terms of Service
          </Link>
          .
        </p>
      </section>
    </LegalPageShell>
  );
}
