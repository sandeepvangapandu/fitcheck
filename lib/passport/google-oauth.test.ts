import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { googleCallback, googleLoginEnabled, googleStart } from './google-oauth';

const ORIGIN = 'https://fitcheck.example';
const AUTH_URL = 'https://auth.example';
const AUTH_KEY = 'anon-fixture-key';

function enable() {
  vi.stubEnv('FITCHECK_LOGIN_MODE', 'google');
  vi.stubEnv('FITCHECK_ORIGIN', ORIGIN);
  vi.stubEnv('FITCHECK_AUTH_URL', AUTH_URL);
  vi.stubEnv('FITCHECK_AUTH_PUBLIC_KEY', AUTH_KEY);
}

function setCookie(h: Headers, name: string): string | undefined {
  return h.getSetCookie().find(c => c.startsWith(name + '='));
}

function cookieHeader(...pairs: Array<[string, string]>) {
  return pairs.map(([n, v]) => `${n}=${v}`).join('; ');
}

const fixedRandom = (value: string) => () => Buffer.from(value);

function googleUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'g-user-1',
    email_confirmed_at: '2026-01-01T00:00:00Z',
    identities: [{ provider: 'google' }],
    app_metadata: { provider: 'google' },
    ...overrides,
  };
}

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('is disabled unless FITCHECK_LOGIN_MODE=google', () => {
  expect(googleLoginEnabled()).toBe(false);
  vi.stubEnv('FITCHECK_LOGIN_MODE', 'google');
  expect(googleLoginEnabled()).toBe(true);
  vi.stubEnv('FITCHECK_LOGIN_MODE', 'true');
  expect(googleLoginEnabled()).toBe(false);
});

it('start returns 404 when the feature is off, and 503 when misconfigured', async () => {
  expect((await googleStart(new Request(ORIGIN + '/api/auth/google/start'))).status).toBe(404);
  vi.stubEnv('FITCHECK_LOGIN_MODE', 'google');
  expect((await googleStart(new Request(ORIGIN + '/api/auth/google/start'))).status).toBe(503);
});

it('start redirects to the Supabase authorize endpoint with a real S256 PKCE challenge and a host-only cookie, never a caller-supplied redirect', async () => {
  enable();
  const res = await googleStart(new Request(ORIGIN + '/api/auth/google/start?redirect_to=https://evil.example'), { random: fixedRandom('fixture-verifier-bytes-000000000') });
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get('location')!);
  expect(location.origin).toBe(AUTH_URL);
  expect(location.pathname).toBe('/auth/v1/authorize');
  expect(location.searchParams.get('provider')).toBe('google');
  const callback = new URL(location.searchParams.get('redirect_to')!);
  expect(callback.origin + callback.pathname).toBe(ORIGIN + '/api/auth/google/callback');
  expect(location.searchParams.get('code_challenge_method')).toBe('s256');
  const cookie = setCookie(res.headers, '__Host-fc_google_oauth')!;
  expect(callback.searchParams.get('state')).toBe(cookie.split('=')[1].split('.')[0]);
  expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure'); expect(cookie).toContain('SameSite=Lax');
  const verifier = cookie.split('=')[1].split(';')[0].split('.')[1];
  expect(createHash('sha256').update(verifier).digest('base64url')).toBe(location.searchParams.get('code_challenge'));
});

it('finishes the exact flow emitted by start when Supabase only appends its code', async () => {
  enable();
  const start = await googleStart(new Request(ORIGIN + '/api/auth/google/start'));
  const authorize = new URL(start.headers.get('location')!);
  const callback = new URL(authorize.searchParams.get('redirect_to')!);
  callback.searchParams.set('code', 'fixture-one-time-code');
  const cookie = setCookie(start.headers, '__Host-fc_google_oauth')!.split(';')[0];
  const complete = vi.fn(async () => 'opaque-fixture');
  const result = await googleCallback(new Request(callback, {headers:{cookie}}), {
    completeLogin: complete,
    fetch: async (_url, init) => {
      const {code_verifier,auth_code} = JSON.parse(String(init?.body));
      expect(auth_code).toBe('fixture-one-time-code');
      expect(createHash('sha256').update(code_verifier).digest('base64url')).toBe(authorize.searchParams.get('code_challenge'));
      return Response.json({access_token:'fixture-only',user:googleUser()});
    },
  });
  expect(result.status).toBe(200);
  expect(complete).toHaveBeenCalledOnce();
});

it('uses a host-only development cookie on a loopback origin', async () => {
  vi.stubEnv('FITCHECK_LOGIN_MODE', 'google');
  vi.stubEnv('FITCHECK_ORIGIN', 'http://127.0.0.1:3000');
  vi.stubEnv('FITCHECK_AUTH_URL', AUTH_URL);
  const res = await googleStart(new Request('http://127.0.0.1:3000/api/auth/google/start'));
  const cookie = setCookie(res.headers, 'fc_dev_google_oauth')!;
  expect(cookie).toBeTruthy(); expect(cookie).not.toContain('Secure');
});

it('completes sign-in: verifies state, exchanges the code with the configured Supabase URL only, and sets the fc_login cookie without leaking the code, verifier or user data', async () => {
  enable();
  const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({ access_token: 'secret-at', user: googleUser() }));
  const completeLogin = vi.fn(async () => 'new-fc-token');
  const req = new Request(ORIGIN + '/api/auth/google/callback?code=auth-code-xyz&state=state-abc', {
    headers: { cookie: cookieHeader(['__Host-fc_google_oauth', 'state-abc.verifier-fixture'], ['__Host-fc_login', 'previous-guest-token']) },
  });
  const res = await googleCallback(req, { fetch: fetcher, completeLogin });
  expect(res.status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [calledUrl, calledInit] = fetcher.mock.calls[0];
  expect(calledUrl.toString()).toBe(AUTH_URL + '/auth/v1/token?grant_type=pkce');
  expect(JSON.parse(calledInit!.body as string)).toEqual({ auth_code: 'auth-code-xyz', code_verifier: 'verifier-fixture' });
  expect(calledInit!.headers).toMatchObject({ apikey: AUTH_KEY });
  expect(completeLogin).toHaveBeenCalledWith('google:g-user-1', 'previous-guest-token');
  const html = await res.text();
  expect(html).toContain('"ok":true');
  expect(html).toContain(JSON.stringify(ORIGIN));
  for (const secret of ['auth-code-xyz', 'verifier-fixture', 'secret-at', 'previous-guest-token', 'new-fc-token', 'g-user-1'])
    expect(html).not.toContain(secret);
  const loginCookie = setCookie(res.headers, '__Host-fc_login')!;
  expect(loginCookie).toContain('new-fc-token'); expect(loginCookie).toContain('Max-Age=2592000'); expect(loginCookie).toContain('HttpOnly');
  const clearedOauthCookie = setCookie(res.headers, '__Host-fc_google_oauth')!;
  expect(clearedOauthCookie).toContain('Max-Age=0');
});

it('reports a cancelled Google consent screen as ok:false without touching the network or creating a session', async () => {
  enable();
  const fetcher = vi.fn(fetch); const completeLogin = vi.fn();
  const req = new Request(ORIGIN + '/api/auth/google/callback?error=access_denied&state=state-abc', {
    headers: { cookie: cookieHeader(['__Host-fc_google_oauth', 'state-abc.verifier-fixture']) },
  });
  const res = await googleCallback(req, { fetch: fetcher, completeLogin });
  expect(await res.text()).toContain('"ok":false');
  expect(fetcher).not.toHaveBeenCalled(); expect(completeLogin).not.toHaveBeenCalled();
  expect(setCookie(res.headers, '__Host-fc_login')).toBeUndefined();
});

it('fails closed on a state/cookie mismatch (cross-site or replayed callback) before any code exchange', async () => {
  enable();
  const fetcher = vi.fn(fetch); const completeLogin = vi.fn();
  const mismatched = new Request(ORIGIN + '/api/auth/google/callback?code=c&state=wrong-state', {
    headers: { cookie: cookieHeader(['__Host-fc_google_oauth', 'state-abc.verifier-fixture']) },
  });
  expect(await (await googleCallback(mismatched, { fetch: fetcher, completeLogin })).text()).toContain('"ok":false');
  const noCookie = new Request(ORIGIN + '/api/auth/google/callback?code=c&state=state-abc');
  expect(await (await googleCallback(noCookie, { fetch: fetcher, completeLogin })).text()).toContain('"ok":false');
  expect(fetcher).not.toHaveBeenCalled(); expect(completeLogin).not.toHaveBeenCalled();
});

it('rejects a token response for a user Supabase has not confirmed as Google-verified', async () => {
  enable();
  const unverified = vi.fn(async () => Response.json({ access_token: 'x', user: googleUser({ email_confirmed_at: null }) }));
  const notGoogle = vi.fn(async () => Response.json({ access_token: 'x', user: googleUser({ identities: [], app_metadata: {} }) }));
  const completeLogin = vi.fn();
  for (const fetcher of [unverified, notGoogle]) {
    const req = new Request(ORIGIN + '/api/auth/google/callback?code=c&state=state-abc', {
      headers: { cookie: cookieHeader(['__Host-fc_google_oauth', 'state-abc.verifier-fixture']) },
    });
    const res = await googleCallback(req, { fetch: fetcher, completeLogin });
    expect(await res.text()).toContain('"ok":false');
  }
  expect(completeLogin).not.toHaveBeenCalled();
});

it('fails closed when the Supabase exchange itself fails or times out, and never calls completeLogin', async () => {
  enable();
  const completeLogin = vi.fn();
  const failing = vi.fn(async () => new Response('nope', { status: 400 }));
  const req = () => new Request(ORIGIN + '/api/auth/google/callback?code=c&state=state-abc', {
    headers: { cookie: cookieHeader(['__Host-fc_google_oauth', 'state-abc.verifier-fixture']) },
  });
  expect(await (await googleCallback(req(), { fetch: failing, completeLogin })).text()).toContain('"ok":false');
  const throwing = vi.fn(async () => { throw new Error('network down'); });
  expect(await (await googleCallback(req(), { fetch: throwing, completeLogin })).text()).toContain('"ok":false');
  expect(completeLogin).not.toHaveBeenCalled();
});

it('callback is 404 while the feature is off, independent of start', async () => {
  const req = new Request(ORIGIN + '/api/auth/google/callback?code=c&state=s');
  expect((await googleCallback(req)).status).toBe(404);
});
