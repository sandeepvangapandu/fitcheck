import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { timingSafeEqual } from 'node:crypto';
import { demoCall, demoOrigin, DEMO_PRODUCT, stateCookie } from '@/lib/demo-store';
import s from '../demo-store.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your size · Demo store', referrer: 'no-referrer', robots: { index: false, follow: false } };

type Result = { status?: string; size?: string; zones?: { name: string; fit: string }[]; error?: string };
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The demo brand's return page: checks the browser-bound state, then exchanges the one-time code once. */
export default async function DemoReturn({ searchParams }: { searchParams: Promise<{ state?: string; result_code?: string }> }) {
  const { state = '', result_code: code = '' } = await searchParams;
  const origin = demoOrigin();
  const saved = origin ? (await cookies()).get(stateCookie(origin))?.value ?? '' : '';
  let result: Result | null = null;
  if (origin && /^[a-f0-9]{64}$/.test(state) && same(state, saved) && /^[a-f0-9]{64}$/.test(code)) {
    const r = await demoCall<Result>('POST', '/v1/results', { resultCode: code });
    result = r.ok ? r.data : { error: r.data.error ?? 'This result has expired.' };
  }
  return <main className={s.page}>
    <header className={s.header}><span className={s.store}>Demo store</span><span className={s.status}><i aria-hidden="true"/>Fitcheck partner example</span></header>
    <section className={s.result}>
      <p className={s.kicker}>{DEMO_PRODUCT.name}</p>
      {!result && <><h1>Start from the product page</h1><p>This link has expired or was opened in another browser. Open the product and tap Find my size again.</p></>}
      {result?.error && <><h1>That result has been used</h1><p>Each Fitcheck answer works once and expires after five minutes. Tap Find my size again.</p></>}
      {result?.status === 'research' && <><h1>Fit received</h1><p>Fitcheck returned a research result. Size recommendations stay off until the accuracy test passes, so the store shows its normal size chart.</p></>}
      {result?.status === 'unsure' && <><h1>Use the size chart</h1><p>Fitcheck could not separate two sizes for this kurta. The store shows its normal size chart.</p></>}
      {result?.status === 'ready' && <><h1>Your size is {result.size}</h1><p>Matched to this kurta’s own size chart.</p></>}
      {result && !result.error && <dl className={s.answer}>
        <div><dt>What the store received</dt><dd>{result.status === 'ready' ? `Size ${result.size}` : result.status === 'research' ? 'Research result' : 'No size'}</dd></div>
        <div><dt>Video, photo, measurements</dt><dd>Not shared</dd></div>
      </dl>}
      <a className={s.again} href="/demo-store">Back to the product</a>
    </section>
    <footer className={s.footer}>A demo of how a partner brand adds Fitcheck. Not a real store; nothing is sold.</footer>
  </main>;
}
