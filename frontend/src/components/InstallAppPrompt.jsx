import { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';

const DISMISS_KEY = 'queuesmart_install_prompt_dismissed';

function isStandaloneMode() {
  if (typeof window === 'undefined') return false;
  return (
    Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
    window.navigator?.standalone === true
  );
}

function isIosSafari() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|Chrome/i.test(ua);
  return isIos && isSafari;
}

export function InstallAppPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [standalone, setStandalone] = useState(() => isStandaloneMode());
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [showIosHint] = useState(() => !isStandaloneMode() && isIosSafari());

  useEffect(() => {
    if (standalone) return undefined;

    const handleBeforeInstall = (event) => {
      event.preventDefault();
      setDeferredPrompt(event);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setStandalone(true);
    };

    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
    const handleDisplayModeChange = (event) => {
      if (event.matches) setStandalone(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    mediaQuery?.addEventListener?.('change', handleDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mediaQuery?.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, [standalone]);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        setStandalone(true);
      }
    } finally {
      setDeferredPrompt(null);
    }
  };

  if (standalone || dismissed) return null;
  if (!deferredPrompt && !showIosHint) return null;

  return (
    <div
      role="region"
      aria-label="Install QueueSmart app"
      className="fixed bottom-14 right-4 left-4 sm:left-auto sm:max-w-sm z-40 bg-surface border border-primary/30 rounded-lg p-sm shadow-md flex items-center justify-between gap-sm"
    >
      {deferredPrompt ? (
        <>
          <div className="flex items-center gap-xs min-w-0">
            <div className="w-8 h-8 rounded-md bg-primary-soft text-primary flex items-center justify-center shrink-0">
              <Download className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="font-label text-xs text-on-surface truncate">
                Install QueueSmart App
              </p>
              <p className="font-body text-[11px] text-muted truncate">
                Quick access from your home screen
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleInstall}
              className="h-[34px] px-sm rounded-md bg-primary text-on-primary font-label text-xs hover:opacity-95"
            >
              Install
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss install prompt"
              className="inline-flex items-center justify-center w-[34px] h-[34px] rounded-md text-muted hover:text-on-surface"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center gap-xs min-w-0">
            <Share className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
            <p className="font-body text-xs text-on-surface">
              Tap <strong>Share</strong> &rarr; <strong>Add to Home Screen</strong> to install
            </p>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss install tip"
            className="inline-flex items-center justify-center w-[30px] h-[30px] rounded-md text-muted hover:text-on-surface shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  );
}
