import type { Metadata } from 'next';
import { DEMO_PRODUCT } from '@/lib/demo-store';
import s from './demo-store.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Demo store · Fitcheck partner example', robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  setup: 'The demo store could not load its size chart. Try again in a moment.',
  unavailable: 'Fitcheck is unavailable right now. Use the size chart below.',
};

function KurtaDrawing() {
  return <svg viewBox="0 0 200 250" fill="none" aria-hidden="true">
    <path d="M70 18 84 12q16 14 32 0l14 6 40 34-16 30-16-12v148q-38 10-76 0V70L46 82 30 52Z" fill="#ecebe7" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
    <path d="M84 12q16 30 32 0M100 30v52" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    {[42, 54, 66].map(y => <circle key={y} cx="104" cy={y} r="2" fill="currentColor"/>)}
    <path d="M58 104h84" stroke="#d2462a" strokeWidth="2.5" strokeLinecap="round"/>
  </svg>;
}

export default async function DemoStore({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return <main className={s.page}>
    <header className={s.header}><span className={s.store}>Demo store</span><span className={s.status}><i aria-hidden="true"/>Fitcheck partner example</span></header>
    <section className={s.product}>
      <div className={s.visual}><KurtaDrawing/></div>
      <div className={s.info}>
        <p className={s.kicker}>Women · Kurtas</p>
        <h1>{DEMO_PRODUCT.name}</h1>
        <p className={s.price}>{DEMO_PRODUCT.price}</p>
        <ul className={s.sizes} aria-label="Sizes">{DEMO_PRODUCT.chart.sizes.map(z => <li key={z.label}>{z.label}</li>)}</ul>
        {error && ERRORS[error] && <p role="alert" className={s.error}>{ERRORS[error]}</p>}
        <form method="post" action="/demo-store/start"><button className={s.find} type="submit">Find my size <b>Fitcheck</b></button></form>
        <p className={s.fine}>Opens Fitcheck. This store only receives a size for this kurta, never your video, photo or measurements.</p>
        <table className={s.chart}>
          <caption className={s.kicker} style={{ textAlign: 'left', paddingBottom: 8 }}>Size chart · body, cm</caption>
          <thead><tr><th>Size</th><th>Chest</th><th>Waist</th></tr></thead>
          <tbody>{DEMO_PRODUCT.chart.sizes.map(z => <tr key={z.label}><td>{z.label}</td><td>{z.chest[0]}–{z.chest[1]}</td><td>{z.waist[0]}–{z.waist[1]}</td></tr>)}</tbody>
        </table>
      </div>
    </section>
    <footer className={s.footer}>A demo of how a partner brand adds Fitcheck. Not a real store; nothing is sold.</footer>
  </main>;
}
