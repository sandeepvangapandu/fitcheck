import { describe, expect, it } from 'vitest';
import { centralRun, ellipseGirth, girthsFromSamples, girthsFromTurn, widthsFromMask } from './turn-girth';

function ellipseMask(width: number, height: number, rx: number, ry: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      if (nx * nx + ny * ny <= 1) mask[y * width + x] = 1;
    }
  }
  return mask;
}

describe('turn girths', () => {
  it('measures a circle as its circumference', () => {
    expect(ellipseGirth(100, 100)).toBeCloseTo(314.2, 1);
  });

  it('grows when the side view is deeper and rejects a sliver', () => {
    expect(ellipseGirth(40, 30)).toBeGreaterThan(ellipseGirth(40, 20));
    expect(() => ellipseGirth(40, 0)).toThrow(/too small/);
  });

  it('uses the central body run and ignores an arm', () => {
    const mask = new Uint8Array(10);
    mask[1] = 1;
    mask[4] = mask[5] = mask[6] = 1;
    expect(centralRun(mask, 10, 0)).toBe(3);
  });

  it('reads chest, waist, and hip widths from a full-body ellipse', () => {
    const mask = ellipseMask(80, 200, 24, 90);
    const widths = widthsFromMask(mask, 80, 200, 180);
    expect(widths).not.toBeNull();
    expect(widths!.chest).toBeGreaterThan(20);
    expect(widths!.hips).toBeGreaterThan(widths!.waist);
  });

  it('returns null when the body is only a small part of the frame', () => {
    const mask = new Uint8Array(80 * 200);
    mask[100 * 80 + 40] = 1;
    expect(widthsFromMask(mask, 80, 200, 180)).toBeNull();
  });

  it('combines the front and side into three girths', () => {
    const girths = girthsFromTurn(
      { chest: 32, waist: 28, hips: 36 },
      { chest: 24, waist: 20, hips: 26 },
    );
    expect(girths.chestCm).toBeGreaterThan(girths.waistCm);
    expect(girths.hipsCm).toBeGreaterThan(girths.waistCm);
    expect(girths.chestCm).toBeLessThan(120);
  });

  it('refuses a turn that never shows a side', () => {
    const front = { facing: true, face: true, widths: { chest: 36, waist: 30, hips: 40 } };
    expect(girthsFromSamples([front, front, front, front])).toBeNull();
    const side = { facing: false, face: false, widths: { chest: 24, waist: 20, hips: 28 } };
    const girths = girthsFromSamples([front, front, front, front, side]);
    expect(girths?.chestCm).toBeGreaterThan(girths?.waistCm ?? 0);
  });
});
