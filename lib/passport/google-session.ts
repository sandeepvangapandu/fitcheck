import { accountForSubject, rotateLogin } from './auth';
import { fail, store } from './store';

/** The Supabase Auth project this deployment's Google provider is registered against, derived from
 * the already-required FITCHECK_AUTH_URL rather than a second env var that could drift out of sync with it. */
function googleProjectScope(): string {
  const url = process.env.FITCHECK_AUTH_URL;
  if (!url?.startsWith('https://')) fail(503, 'Google sign-in is not configured.');
  return new URL(url).host;
}

/**
 * Completes a Google sign-in. The caller (the OAuth callback route; out of this module's scope) must
 * already have verified the ID token with Supabase Auth or Google and pass only the verified `sub`
 * claim here -- this function does no token verification of its own.
 *
 * Mints and rotates the same app login cookie token the OTP flow uses (`rotateLogin`), against the
 * same accounts/profiles/usage-meter tables, but under a *distinct* Google identity namespace scoped
 * to the configured Supabase project (`accountForSubject`). It never merges into an account by a
 * matching email or phone, and a Google subject can never collide with an OTP identity even if the
 * raw strings happened to match, because the HMAC input includes both the "google" kind and the
 * project scope.
 */
export async function completeGoogleLogin(verifiedSubject: string, previousFitToken: string): Promise<string> {
  if (typeof verifiedSubject !== 'string' || !verifiedSubject || verifiedSubject.length > 255) fail(400, 'Bad Google subject.');
  if (typeof previousFitToken !== 'string') fail(400, 'Bad session token.');
  const scope = googleProjectScope();
  const db = await store();
  return db.tx(async () => {
    await db.prune();
    const subject = db.privateIndex('identity', 'google:' + scope + ':' + verifiedSubject);
    const id = await accountForSubject(db, subject, 'google');
    await db.run('UPDATE accounts SET last_login=? WHERE id=?', db.now(), id);
    return rotateLogin(db, id, previousFitToken);
  });
}
