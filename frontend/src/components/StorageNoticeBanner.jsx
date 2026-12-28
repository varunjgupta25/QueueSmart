import { useState } from 'react';
import { Link } from 'react-router-dom';

const STORAGE_NOTICE_KEY = 'queuesmart_storage_notice_ack';

function readAcknowledged() {
  try {
    return localStorage.getItem(STORAGE_NOTICE_KEY) === '1';
  } catch {
    return false;
  }
}

export function StorageNoticeBanner() {
  const [dismissed, setDismissed] = useState(() => readAcknowledged());

  if (dismissed) return null;

  const handleAcknowledge = () => {
    try {
      localStorage.setItem(STORAGE_NOTICE_KEY, '1');
    } catch {
      // Ignore storage quota/privacy-mode errors
    }
    setDismissed(true);
  };

  return (
    <aside
      aria-label="Essential storage notice"
      className="fixed bottom-3 left-3 right-3 z-30 mx-auto max-w-xl bg-surface border border-border rounded-lg shadow-lg px-md py-sm flex flex-wrap items-center justify-between gap-sm"
    >
      <p className="font-body text-xs sm:text-body-md text-on-surface flex-1 min-w-[200px]">
        QueueSmart uses essential browser storage only for sign-in and queue state — no ad or
        tracking cookies.{' '}
        <Link to="/cookies" className="text-primary font-label hover:underline">
          Learn more
        </Link>
      </p>
      <button
        type="button"
        onClick={handleAcknowledge}
        className="inline-flex items-center justify-center h-[36px] px-md rounded-md bg-primary text-on-primary font-label text-xs sm:text-body-md hover:opacity-95 shrink-0"
      >
        Acknowledge
      </button>
    </aside>
  );
}
