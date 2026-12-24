import { describe, expect, it } from 'vitest';
import { GOOGLE_MESSAGE_TYPE, isGoogleMessage, isTrustedGoogleEvent } from './google-auth';

describe('isGoogleMessage', () => {
  it('accepts the documented shape', () => {
    expect(isGoogleMessage({ type: GOOGLE_MESSAGE_TYPE, ok: true })).toBe(true);
    expect(isGoogleMessage({ type: GOOGLE_MESSAGE_TYPE, ok: false })).toBe(true);
  });
  it('rejects anything else', () => {
    expect(isGoogleMessage(null)).toBe(false);
    expect(isGoogleMessage('fitcheck:google')).toBe(false);
    expect(isGoogleMessage({ type: 'fitcheck:google', ok: 'true' })).toBe(false);
    expect(isGoogleMessage({ type: 'something-else', ok: true })).toBe(false);
    expect(isGoogleMessage({ ok: true })).toBe(false);
  });
});

describe('isTrustedGoogleEvent', () => {
  const popup = { name: 'popup' };
  const origin = 'https://fit.example';
  const good = { type: GOOGLE_MESSAGE_TYPE, ok: true };

  it('trusts same-origin messages from the exact popup window', () => {
    expect(isTrustedGoogleEvent({ origin, source: popup, data: good }, origin, popup)).toBe(true);
  });
  it('rejects a mismatched origin even from the right window', () => {
    expect(isTrustedGoogleEvent({ origin: 'https://evil.example', source: popup, data: good }, origin, popup)).toBe(false);
  });
  it('rejects the right origin from a different window (e.g. another same-origin tab)', () => {
    const other = { name: 'other-tab' };
    expect(isTrustedGoogleEvent({ origin, source: other, data: good }, origin, popup)).toBe(false);
  });
  it('rejects a null popup reference', () => {
    expect(isTrustedGoogleEvent({ origin, source: null, data: good }, origin, null)).toBe(false);
  });
  it('rejects a malformed payload even from the right origin and window', () => {
    expect(isTrustedGoogleEvent({ origin, source: popup, data: { ok: true } }, origin, popup)).toBe(false);
    expect(isTrustedGoogleEvent({ origin, source: popup, data: 'ok' }, origin, popup)).toBe(false);
  });
});
