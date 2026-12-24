import s from './landing-hero.module.css';

/** Shopper landing copy. Presentational only; PassportRoom wires the actions. */
export default function LandingHero({ inStore }: { inStore: boolean }) {
  return (
    <div className={s.hero}>
      <h1>One turn.<br/>Your fit, everywhere.</h1>
      <p className={s.lede}>
        {inStore
          ? 'Turn once in front of your phone, or bring a fit you’ve saved. This store only sees the size, never your video or measurements.'
          : 'Turn once in front of your phone. Keep a private fit for yourself and your family, and use it at any store that supports Fitcheck.'}
      </p>
      <ul className={s.chips}>
        <li>Measured on the phone</li>
        <li>No sign-in to measure</li>
        <li>Profiles for family</li>
      </ul>
    </div>
  );
}
