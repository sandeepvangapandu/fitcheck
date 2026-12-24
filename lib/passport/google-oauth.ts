// Google sign-in via Supabase Auth (PKCE). This module only talks to the Supabase
// GoTrue REST API directly (same style as ./auth.ts) — no Supabase SDK dependency.
//
// The callback mints the same server-side household session used by the private fit API.
import { completeGoogleLogin } from './google-session';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { PartnerError } from '../partner-service';

export function fail(status: number, message: string): never { throw new PartnerError(message, status); }

export type CompleteGoogleLogin = (verifiedSubject: string, previousFitToken: string) => Promise<string>;

type StartDeps = { origin?: string; authUrl?: string; random?: () => Buffer };
type CallbackDeps = {
  origin?: string; authUrl?: string; authKey?: string;
  fetch?: typeof fetch; completeLogin?: CompleteGoogleLogin;
};

const CALLBACK_PATH = '/api/auth/google/callback';
const OAUTH_COOKIE = 'google_oauth';
const LOGIN_COOKIE = 'login';
const OAUTH_COOKIE_TTL = 600; // 10 minutes — short-lived, single use
const LOGIN_COOKIE_TTL = 30 * 86400; // 30 days, matches the existing fc_login cookie

export function googleLoginEnabled(): boolean {
  return process.env.FITCHECK_LOGIN_MODE === 'google';
}

function canonicalOrigin(override?: string): string {
  const origin = override ?? process.env.FITCHECK_ORIGIN;
  if (!origin || new URL(origin).origin !== origin || !(origin.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)))
    fail(503, 'Fitcheck is not configured.');
  return origin;
}

function authEndpoint(deps: { authUrl?: string }): string {
  const url = deps.authUrl ?? process.env.FITCHECK_AUTH_URL;
  if (!url?.startsWith('https://')) fail(503, 'Google sign-in is not configured.');
  return url;
}

function authKey(deps: { authKey?: string }): string {
  const key = deps.authKey ?? process.env.FITCHECK_AUTH_PUBLIC_KEY;
  if (!key) fail(503, 'Google sign-in is not configured.');
  return key;
}

function cookiePrefix(origin: string) {
  const secure = origin.startsWith('https:');
  return { secure, prefix: secure ? '__Host-fc_' : 'fc_dev_' };
}

function readCookie(request: Request, prefix: string, name: string): string {
  const header = request.headers.get('cookie') ?? '';
  const full = prefix + name + '=';
  const entry = header.split(';').map(s => s.trim()).find(s => s.startsWith(full));
  return entry ? entry.slice(full.length) : '';
}

function setCookie(headers: Headers, prefix: string, secure: boolean, name: string, value: string, maxAge: number) {
  headers.append('set-cookie', `${prefix}${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a), bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

// PKCE pair per RFC 7636: verifier is 43 unreserved base64url chars; challenge is
// BASE64URL(SHA256(ASCII(verifier))) for the S256 method.
function pkcePair(random: () => Buffer) {
  const verifier = random().toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function securityHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', ...extra });
}

/** GET /api/auth/google/start — redirects the browser to Supabase's Google authorize endpoint. */
export async function googleStart(_request: Request, deps: StartDeps = {}): Promise<Response> {
  if (!googleLoginEnabled()) return new Response('Not found.', { status: 404 });
  try {
    const origin = canonicalOrigin(deps.origin);
    const authUrl = authEndpoint(deps);
    const { secure, prefix } = cookiePrefix(origin);
    const { verifier, challenge } = pkcePair(deps.random ?? (() => randomBytes(32)));
    const state = (deps.random ?? (() => randomBytes(32)))().toString('base64url');
    const callback = new URL(CALLBACK_PATH, origin);
    // Supabase adds the one-time code to redirect_to. Its upstream OAuth state
    // belongs to Supabase; carry our separate browser-flow state in this URL.
    callback.searchParams.set('state', state);
    const authorize = new URL('/auth/v1/authorize', authUrl);
    authorize.searchParams.set('provider', 'google');
    authorize.searchParams.set('redirect_to', callback.href);
    authorize.searchParams.set('code_challenge', challenge);
    authorize.searchParams.set('code_challenge_method', 's256');
    const headers = securityHeaders({ location: authorize.toString() });
    setCookie(headers, prefix, secure, OAUTH_COOKIE, `${state}.${verifier}`, OAUTH_COOKIE_TTL);
    return new Response(null, { status: 302, headers });
  } catch (e) {
    return new Response(e instanceof PartnerError ? e.message : 'Fitcheck is temporarily unavailable.', { status: e instanceof PartnerError ? e.status : 503 });
  }
}

function popupHtml(ok: boolean, origin: string): string {
  const payload = JSON.stringify({ type: 'fitcheck:google', ok });
  const fallback = ok ? 'Signed in. You can close this window.' : 'Sign-in did not complete.';
  // No secrets, tokens, codes or user data ever reach this page — only a boolean outcome.
  return `<!doctype html><html><head><meta charset="utf-8"><title>Fitcheck</title></head><body><script>
(function(){
  try {
    if (window.opener) {
      window.opener.postMessage(${payload}, ${JSON.stringify(origin)});
      window.close();
      return;
    }
  } catch (e) {}
  document.body.textContent = ${JSON.stringify(fallback)};
  var a = document.createElement('a'); a.href = '/'; a.textContent = 'Return to Fitcheck';
  document.body.appendChild(document.createElement('br'));
  document.body.appendChild(a);
})();
</script></body></html>`;
}

function popupResponse(ok: boolean, origin: string, headers: Headers): Response {
  headers.set('content-type', 'text/html; charset=utf-8');
  return new Response(popupHtml(ok, origin), { status: ok ? 200 : 400, headers });
}

// Accepts only a Supabase user object backed by a Google identity that Supabase has
// itself confirmed. Fails closed on any ambiguity instead of guessing.
function verifiedGoogleSubject(user: unknown): string | null {
  if (!user || typeof user !== 'object') return null;
  const u = user as Record<string, unknown>;
  if (typeof u.id !== 'string' || !u.id) return null;
  if (!u.email_confirmed_at && !u.confirmed_at) return null;
  const identities = Array.isArray(u.identities) ? u.identities : [];
  const hasGoogleIdentity = identities.some(i => !!i && typeof i === 'object' && (i as Record<string, unknown>).provider === 'google');
  const appMetadata = u.app_metadata as Record<string, unknown> | undefined;
  if (!hasGoogleIdentity && appMetadata?.provider !== 'google') return null;
  return 'google:' + u.id; // namespaced: an immutable, separate identity from email/phone logins — never auto-merged
}

/** GET /api/auth/google/callback — verifies state, exchanges the code, then signs in. */
export async function googleCallback(request: Request, deps: CallbackDeps = {}): Promise<Response> {
  if (!googleLoginEnabled()) return new Response('Not found.', { status: 404 });
  let origin: string;
  try { origin = canonicalOrigin(deps.origin); } catch { return new Response('Fitcheck is not configured.', { status: 503 }); }
  const { secure, prefix } = cookiePrefix(origin);
  const headers = securityHeaders();
  // Single use: clear the short-lived PKCE cookie as soon as it's read, before any outcome
  // is decided, so the same callback link can never be replayed to sign in twice.
  setCookie(headers, prefix, secure, OAUTH_COOKIE, '', 0);
  try {
    const url = new URL(request.url);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const providerError = url.searchParams.get('error');
    const raw = readCookie(request, prefix, OAUTH_COOKIE);
    const [cookieState, verifier] = raw.split('.', 2);
    if (providerError) return popupResponse(false, origin, headers);
    if (!code || !state || !cookieState || !verifier || !timingSafeEqualStr(cookieState, state)) return popupResponse(false, origin, headers);
    const fetcher = deps.fetch ?? fetch;
    const res = await fetcher(new URL('/auth/v1/token?grant_type=pkce', authEndpoint(deps)), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { apikey: authKey(deps), 'content-type': 'application/json' },
      body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
    });
    if (!res.ok) return popupResponse(false, origin, headers);
    const data: unknown = await res.json();
    const subject = verifiedGoogleSubject((data as Record<string, unknown> | undefined)?.user);
    if (!subject) return popupResponse(false, origin, headers);
    const previousFitToken = readCookie(request, prefix, LOGIN_COOKIE);
    if (!data || typeof data !== 'object' || !('access_token' in data) || typeof data.access_token !== 'string' || !data.access_token) return popupResponse(false, origin, headers);
    const complete = deps.completeLogin ?? completeGoogleLogin;
    const token = await complete(subject, previousFitToken);
    setCookie(headers, prefix, secure, LOGIN_COOKIE, token, LOGIN_COOKIE_TTL);
    return popupResponse(true, origin, headers);
  } catch {
    return popupResponse(false, origin, headers);
  }
}
