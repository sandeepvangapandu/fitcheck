import { describe, expect, it } from 'vitest';
import { EXAMPLE_FIT, fitReportRows } from './fit-report-rows';

describe('fitReportRows', () => {
  it('never shows a real scan\u2019s chest/waist/hips as a measurement until validated', () => {
    const rows = fitReportRows(171.4, false);
    const byLabel = Object.fromEntries(rows.map(r => [r.label, r]));
    expect(byLabel['Chest'].value).toBe('Captured');
    expect(byLabel['Natural waist'].value).toBe('Captured');
    expect(byLabel['Hips'].value).toBe('Captured');
    expect(byLabel['Chest'].value).not.toMatch(/cm/);
    expect(byLabel['Natural waist'].value).not.toMatch(/cm/);
    expect(byLabel['Hips'].value).not.toMatch(/cm/);
  });
  it('shows the height the shopper entered, rounded, and labelled as theirs', () => {
    const rows = fitReportRows(171.4, false);
    const height = rows.find(r => r.label === 'Height')!;
    expect(height.value).toBe('171 cm');
    expect(height.note).toBe('Entered by you');
  });
  it('labels the example as fictional sample numbers, with no "entered by you" note', () => {
    const rows = fitReportRows(999, true);
    expect(rows.map(r => r.value)).toEqual([`${EXAMPLE_FIT.heightCm} cm`, `${EXAMPLE_FIT.chestCm} cm`, `${EXAMPLE_FIT.waistCm} cm`, `${EXAMPLE_FIT.hipsCm} cm`]);
    expect(rows.find(r => r.label === 'Height')!.note).toBeUndefined();
  });
});
