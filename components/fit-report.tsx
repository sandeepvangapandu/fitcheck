import { fitReportRows } from './fit-report-rows';
import s from './fit-report.module.css';

/**
 * Shows the shopper's own height (they typed it in) plus which three areas the turn captured --
 * never centimetres or a size for chest/waist/hips, because that accuracy check hasn't shipped
 * yet. `example` renders the clearly-labelled fictional sample used by "see an example result";
 * it is never saved and never shares a code path with a real scan's data.
 */
export default function FitReport({ heightCm, example = false }: { heightCm: number; example?: boolean }) {
  const rows = fitReportRows(heightCm, example);
  return (
    <section aria-label={example ? 'Fictional example result' : 'Your scan result'} className={example ? `${s.report} ${s.example}` : s.report}>
      {example && <p className={s.badge}>EXAMPLE · NOT YOUR DATA</p>}
      <p className={s.eyebrow}>{example ? 'Sample · fictional body' : 'Your scan'}</p>
      <dl>
        {rows.map(row => (
          <div key={row.label}>
            <dt>{row.label}{row.note && <small>{row.note}</small>}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
      <p>
        {example
          ? 'This is a made-up example so you can see the layout. It is not a real scan and it is never saved.'
          : 'Chest, waist and hips were captured in your turn. We are checking the accuracy against tape measurements before showing centimetres or recommending a size.'}
      </p>
    </section>
  );
}
