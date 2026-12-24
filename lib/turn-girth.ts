/** Girths from the front and side outline of one turn. Widths are centimetres, not pixels. */

export type Widths = { chest: number; waist: number; hips: number };
export type Girths = { chestCm: number; waistCm: number; hipsCm: number };

/** Ramanujan's approximation. A circle of diameter D is ellipseGirth(D, D). */
export function ellipseGirth(frontCm: number, sideCm: number): number {
  if (!(frontCm > 1) || !(sideCm > 1)) throw new Error('Outline width is too small.');
  const a = frontCm / 2;
  const b = sideCm / 2;
  const h = ((a - b) / (a + b)) ** 2;
  return Math.round(Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h))) * 10) / 10;
}

/**
 * Widest central run on one mask row. The mask is packed row-major, 0 or 1.
 * Arms away from the centre are ignored.
 */
export function centralRun(mask: Uint8Array, width: number, y: number): number | null {
  if (width < 2 || y < 0 || y >= mask.length / width) return null;
  const start = y * width;
  let best = 0;
  let run = 0;
  let runStart = 0;
  const center = (width - 1) / 2;
  for (let x = 0; x <= width; x += 1) {
    const on = x < width && mask[start + x] > 0;
    if (on && run === 0) runStart = x;
    if (on) run += 1;
    if (!on && run > 0) {
      const middle = runStart + (run - 1) / 2;
      if (Math.abs(middle - center) <= width * 0.28 && run > best) best = run;
      run = 0;
    }
  }
  return best > 1 ? best : null;
}

/** Chest, waist, and hip outline widths in centimetres from a person mask and the typed height. */
export function widthsFromMask(mask: Uint8Array, width: number, height: number, heightCm: number): Widths | null {
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    let on = false;
    for (let x = 0; x < width; x += 1) if (mask[y * width + x] > 0) { on = true; break; }
    if (on) {
      if (top < 0) top = y;
      bottom = y;
    }
  }
  const span = bottom - top;
  if (span < height * 0.4) return null;
  const row = (fraction: number) => centralRun(mask, width, Math.round(bottom - span * fraction));
  const chest = row(0.72);
  const waist = row(0.63);
  const hips = row(0.52);
  if (chest === null || waist === null || hips === null) return null;
  const scale = heightCm / span;
  return { chest: Math.round(chest * scale * 10) / 10, waist: Math.round(waist * scale * 10) / 10, hips: Math.round(hips * scale * 10) / 10 };
}

/** Front is the wide view. Side is the narrow view. Both are required. */
export function girthsFromTurn(front: Widths, side: Widths): Girths {
  return {
    chestCm: ellipseGirth(front.chest, side.chest),
    waistCm: ellipseGirth(front.waist, side.waist),
    hipsCm: ellipseGirth(front.hips, side.hips),
  };
}

export type TurnSample = { facing: boolean; face: boolean; widths: Widths };

/** Uses the facing frames as the front and the narrowest frame as the side. */
export function girthsFromSamples(samples: TurnSample[]): Girths | null {
  const frontSamples = samples.filter((sample) => sample.facing && sample.face);
  if (frontSamples.length < 4) return null;
  const front = medianWidths(frontSamples.map((sample) => sample.widths));
  const side = samples.reduce((narrowest, sample) => sample.widths.chest < narrowest.chest ? sample.widths : narrowest, samples[0].widths);
  if (side.chest > front.chest * 0.85) return null;
  return girthsFromTurn(front, side);
}

function medianWidths(samples: Widths[]): Widths {
  const middle = (key: keyof Widths) => {
    const values = samples.map((sample) => sample[key]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  };
  return { chest: middle('chest'), waist: middle('waist'), hips: middle('hips') };
}
