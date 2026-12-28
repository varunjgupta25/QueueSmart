import { Link } from 'react-router-dom';
import { LegalPageShell } from '../components/LegalPageShell';

const STORAGE_ENTRIES = [
  {
    type: 'localStorage',
    key: 'queuesmart_token',
    purpose: 'Stores your signed Bearer JWT so API and WebSocket requests stay authenticated.',
    duration: 'Until logout or token expiry (24h)',
    category: 'Essential',
  },
  {
    type: 'localStorage',
    key: 'queuesmart_user',
    purpose: 'Stores your signed-in email and role for route protection and UI display.',
    duration: 'Until logout or browser storage clear',
    category: 'Essential',
  },
  {
    type: 'sessionStorage',
    key: 'queuesmart_tab_token, queuesmart_tab_user',
    purpose: 'Isolates per-tab customer and staff sessions in the same browser.',
    duration: 'Browser tab session',
    category: 'Essential',
  },
  {
    type: 'sessionStorage',
    key: 'queuesmart_pending_email, queuesmart_session_expired',
    purpose: 'Preserves OTP verification email across steps and displays session-expiry notices.',
    duration: 'Browser tab session',
    category: 'Essential',
  },
  {
    type: 'sessionStorage',
    key: 'queuesmart_staff_counter_id',
    purpose: 'Remembers the currently selected counter on the Staff Counter page.',
    duration: 'Browser tab session',
    category: 'Essential',
  },
  {
    type: 'localStorage',
    key: 'queuesmart_storage_notice_ack',
    purpose: 'Remembers that you dismissed the essential storage notice banner.',
    duration: 'Persistent until cleared',
    category: 'Essential',
  },
];

export function CookiePolicyPage() {
  return (
    <LegalPageShell title="Cookie &amp; Storage Policy" effectiveDate="December 27, 2026">
      <p className="font-body text-body-lg text-on-surface text-pretty">
        QueueSmart is a queue management software platform used by participating organizations (such
        as banks, clinics, government offices, and other service centers) &mdash; not a bank or
        financial institution. QueueSmart uses <strong>essential browser storage only</strong> to
        keep you signed in and maintain live queue and counter state. We use{' '}
        <strong>no advertising, behavioral analytics, or cross-site tracking cookies</strong>.
      </p>

      <section className="flex flex-col gap-sm">
        <h2 className="font-title text-title-md text-on-surface">Storage Used by QueueSmart</h2>
        <div className="overflow-x-auto border border-border rounded-md">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border bg-background text-muted">
                <th className="py-sm px-md font-label text-label-md">Storage Type</th>
                <th className="py-sm px-md font-label text-label-md">Name / Key</th>
                <th className="py-sm px-md font-label text-label-md">Purpose</th>
                <th className="py-sm px-md font-label text-label-md">Duration</th>
                <th className="py-sm px-md font-label text-label-md">Category</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {STORAGE_ENTRIES.map((row) => (
                <tr key={row.key}>
                  <td className="py-sm px-md font-label text-body-md text-on-surface whitespace-nowrap">
                    {row.type}
                  </td>
                  <td className="py-sm px-md font-body text-body-md text-on-surface">
                    <code>{row.key}</code>
                  </td>
                  <td className="py-sm px-md font-body text-body-md text-muted">{row.purpose}</td>
                  <td className="py-sm px-md font-body text-body-md text-muted whitespace-nowrap">
                    {row.duration}
                  </td>
                  <td className="py-sm px-md font-label text-body-md text-primary whitespace-nowrap">
                    {row.category}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-xs">
        <h2 className="font-title text-title-md text-on-surface">Managing or Clearing Storage</h2>
        <p className="font-body text-body-md text-on-surface text-pretty">
          You can sign out at any time using the <strong>Log out</strong> button, or clear site
          data/storage from your browser&apos;s site settings. Clearing essential storage logs you
          out of your active session. For details on personal data handling, see our{' '}
          <Link to="/privacy" className="text-primary font-label hover:underline">
            Privacy Policy
          </Link>
          .
        </p>
      </section>
    </LegalPageShell>
  );
}
