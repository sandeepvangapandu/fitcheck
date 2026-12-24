'use client';
import { useEffect, useRef, useState } from 'react';
import { isTrustedGoogleEvent } from './google-auth';

const WIDTH = 420, HEIGHT = 560, TIMEOUT_MS = 120_000;

/**
 * "Continue with Google" button for the consumer and merchant routes. Opens the backend's
 * popup flow (GET /api/auth/google/start) and waits for its callback's postMessage. Never
 * touches scan/merchant state itself -- the caller decides what to do once signed in.
 */
export default function GoogleContinue({
  busy,
  onDone,
  onCancelled,
  onError,
  className,
}: {
  className?: string;
  busy: boolean;
  onDone: () => void;
  onCancelled: () => void;
  onError: (message: string) => void;
}) {
  const popup = useRef<Window | null>(null);
  const [opening, setOpening] = useState(false);

  const cancelListeners = useRef<(() => void) | null>(null);
  useEffect(() => () => { cancelListeners.current?.(); popup.current?.close(); popup.current = null; }, []);

  function start() {
    if (opening || busy) return;
    const left = Math.max(0, (window.screen.width - WIDTH) / 2);
    const top = Math.max(0, (window.screen.height - HEIGHT) / 2);
    const win = window.open('/api/auth/google/start', 'fitcheck-google', `width=${WIDTH},height=${HEIGHT},left=${left},top=${top}`);
    if (!win) { onError('Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.'); return; }
    popup.current = win;
    setOpening(true);
    const origin = window.location.origin;
    let settled = false;
    const watch = window.setInterval(() => { if (popup.current?.closed) finish(onCancelled); }, 500);
    const timer = window.setTimeout(() => finish(() => onError('Google sign-in timed out. Try again.')), TIMEOUT_MS);
    function finish(run: () => void) {
      if (settled) return;
      settled = true;
      cancelListeners.current?.();
      cancelListeners.current = null;
      popup.current?.close();
      popup.current = null;
      setOpening(false);
      run();
    }
    function onMessage(event: MessageEvent) {
      if (!isTrustedGoogleEvent(event, origin, popup.current)) return;
      finish(() => (event.data.ok ? onDone() : onError('Google sign-in didn\u2019t complete. Try again.')));
    }
    cancelListeners.current = () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(watch);
      window.clearTimeout(timer);
    };
    window.addEventListener('message', onMessage);
  }

  return (
    <button type="button" className={className} disabled={busy || opening} onClick={start}>
      {/* Google "G" mark, per Google's sign-in branding guidelines. */}
      <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
      </svg>
      {opening ? 'Waiting for Google\u2026' : 'Continue with Google'}
    </button>
  );
}
