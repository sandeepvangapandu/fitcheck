// Pure helpers for the Google sign-in popup handshake. No DOM state here so the
// origin/source checks stay unit-testable without a browser.
export const GOOGLE_MESSAGE_TYPE = 'fitcheck:google' as const;
export type GoogleMessage = { type: typeof GOOGLE_MESSAGE_TYPE; ok: boolean };

export function isGoogleMessage(value: unknown): value is GoogleMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { type?: unknown }).type === GOOGLE_MESSAGE_TYPE &&
    typeof (value as { ok?: unknown }).ok === 'boolean'
  );
}

/**
 * The callback popup can be opened on our own origin by anyone embedding a link, so a message
 * is only trusted when BOTH the origin matches this app AND the sender is the exact popup we
 * opened. Checking only one of the two lets another same-origin tab or a stale popup spoof it.
 */
export function isTrustedGoogleEvent(
  event: { origin: string; source: unknown; data: unknown },
  expectedOrigin: string,
  popup: unknown,
): event is { origin: string; source: unknown; data: GoogleMessage } {
  return event.origin === expectedOrigin && event.source === popup && popup != null && isGoogleMessage(event.data);
}
