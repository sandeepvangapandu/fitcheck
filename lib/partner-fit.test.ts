import { describe, expect, it } from 'vitest';
import {
  chartFor,
  parseChart,
  partnerResult,
  readoutForSelectedSize,
  replaceTryOnPhoto,
  type FitRecord,
  type SizeChart,
  type TryOnPhoto,
} from './partner-fit';

const chart: SizeChart = {
  measures: 'body',
  stretch: 'none',
  unit: 'cm',
  sizes: [
    { label: 'S', chest: [80, 86], waist: [64, 70] },
    { label: 'M', chest: [87, 93], waist: [71, 77] },
    { label: 'L', chest: [94, 101], waist: [78, 86] },
  ],
};

const body = { chest: 90, waist: 74, hips: 98 };
const record: FitRecord = { heightCm: 162, body, photo: null };
const photo: TryOnPhoto = {
  id: 'photo-2',
  bytes: 400_000,
  width: 768,
  height: 1152,
  mimeType: 'image/jpeg',
  onePersonFacing: true,
};

describe('partner fit contract', () => {
  it('uses the product chart and otherwise the brand default', () => {
    const fallback = parseChart({ ...chart, sizes: chart.sizes.map((size) => ({ ...size, label: `D-${size.label}` })) });
    expect(chartFor(chart, fallback)).toBe(chart);
    expect(chartFor(null, fallback)?.sizes[0].label).toBe('D-S');
    expect(chartFor(null, null)).toBeNull();
  });

  it('rejects a chart that mixes up the span', () => {
    expect(() => parseChart({ ...chart, measures: 'flat' })).toThrow(/body or garment/);
    expect(() => parseChart({
      ...chart,
      sizes: [{ label: 'S', chest: [80, 86] }, { label: 'M', chest: [93, 87] }],
    })).toThrow(/chest/);
  });

  it('marks a larger selected size loose without changing the try-on picture', () => {
    const readout = readoutForSelectedSize('blouse-441', chart, body, 'L');
    expect(readout.recommendedSize).toBe('M');
    expect(readout.zones).toEqual([
      { name: 'chest', fit: 'loose' },
      { name: 'waist', fit: 'loose' },
    ]);
    expect(readout.preview).toBe('style_only');
    expect(JSON.stringify(readout)).not.toMatch(/90|74|98/);
  });

  it('lets stretch pull a near miss back to close', () => {
    const stretch = { ...chart, stretch: 'high' as const };
    expect(readoutForSelectedSize('blouse-441', stretch, { ...body, chest: 95 }, 'M').zones[0]).toEqual({ name: 'chest', fit: 'close' });
    expect(readoutForSelectedSize('blouse-441', chart, { ...body, chest: 95 }, 'M').zones[0].fit).toBe('tight');
  });

  it('treats a garment range as finished-garment ease, not as the body', () => {
    const garment: SizeChart = {
      measures: 'garment',
      stretch: 'none',
      unit: 'cm',
      sizes: [{ label: 'M', chest: [96, 100], waist: [78, 82] }],
    };
    expect(readoutForSelectedSize('shirt-1', garment, body, 'M').zones).toEqual([
      { name: 'chest', fit: 'good' },
      { name: 'waist', fit: 'good' },
    ]);
  });

  it('replaces the try-on photo and keeps the measurements', () => {
    const next = replaceTryOnPhoto(record, photo);
    expect(next.photo?.id).toBe('photo-2');
    expect(next.body).toEqual(record.body);
    expect(next.body).not.toBe(record.body);
    expect(() => replaceTryOnPhoto(record, { ...photo, height: 900, width: 1200 })).toThrow(/upright/);
  });

  it('hides the size until sizing is enabled, and hides centimetres either way', () => {
    const readout = readoutForSelectedSize('blouse-441', chart, body, 'M');
    expect(partnerResult(readout, false)).toEqual({ status: 'research' });
    expect(partnerResult(null, true)).toEqual({ status: 'unsure' });
    const ready = partnerResult(readout, true);
    expect(ready).toMatchObject({ status: 'ready', size: 'M', selectedSize: 'M', preview: 'style_only' });
    expect(JSON.stringify(ready)).not.toMatch(/chestCm|waistCm|hipsCm/);
  });
});
