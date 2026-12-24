// Pure row-building for the fit summary. Kept separate from the JSX so the "no numbers until
// validated" rule is a unit-testable contract, not something only visible by reading the markup.
export type ReportRow = { label: string; value: string; note?: string };

/** Fictional body used only for the "see an example result" screen. Never a real shopper. */
export const EXAMPLE_FIT = { heightCm: 170, chestCm: 94, waistCm: 79, hipsCm: 98 } as const;

export function fitReportRows(heightCm: number, example: boolean): ReportRow[] {
  const sample = EXAMPLE_FIT;
  return [
    { label: 'Height', value: `${Math.round(example ? sample.heightCm : heightCm)} cm`, note: example ? undefined : 'Entered by you' },
    { label: 'Chest', value: example ? `${sample.chestCm} cm` : 'Captured' },
    { label: 'Natural waist', value: example ? `${sample.waistCm} cm` : 'Captured' },
    { label: 'Hips', value: example ? `${sample.hipsCm} cm` : 'Captured' },
  ];
}
