import { randomBytes } from 'node:crypto';
import { DEMO_PRODUCT, demoCall, demoOrigin, stateCookie } from '@/lib/demo-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The demo brand's "server": upserts its chart, opens a Fitcheck session, and binds the return to this browser. */
export async function POST(request: Request) {
  const origin = demoOrigin();
  const back = (reason: string) => Response.redirect(new URL('/demo-store?error=' + reason, origin ?? request.url), 303);
  if (!origin) return new Response('The demo store is not configured.', { status: 503 });
  // With Referrer-Policy: no-referrer, browsers send `Origin: null` on form posts; Sec-Fetch-Site still proves same-origin.
  const from = request.headers.get('origin'), site = request.headers.get('sec-fetch-site');
  if (!(from === origin || ((from === null || from === 'null') && site === 'same-origin'))) return new Response('Open the demo store to continue.', { status: 403 });
  try {
    const chart = await demoCall('PUT', `/v1/products/${DEMO_PRODUCT.id}/chart`, DEMO_PRODUCT.chart);
    if (!chart.ok) return back('setup');
    const state = randomBytes(32).toString('hex');
    const callback = new URL('/demo-store/return', origin);
    callback.searchParams.set('state', state);
    const session = await demoCall<{ scanPath?: string }>('POST', '/v1/sessions', { productId: DEMO_PRODUCT.id, productName: DEMO_PRODUCT.name, returnUrl: callback.href });
    if (!session.ok || !session.data.scanPath?.startsWith('/s/')) return back('unavailable');
    const secure = origin.startsWith('https:');
    return new Response(null, { status: 303, headers: {
      location: new URL(session.data.scanPath, origin).href,
      'set-cookie': `${stateCookie(origin)}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800${secure ? '; Secure' : ''}`,
      'cache-control': 'no-store',
    } });
  } catch {
    return back('unavailable');
  }
}
