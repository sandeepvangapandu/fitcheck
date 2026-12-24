/** Partner size charts and the size the shopper selected. No body centimetres leave this module. */

export const STRETCHES = ['none', 'low', 'medium', 'high'] as const;
export const ZONE_NAMES = ['chest', 'waist', 'hips'] as const;
export type Stretch = (typeof STRETCHES)[number];
export type ZoneName = (typeof ZONE_NAMES)[number];
export type FitWord = 'good' | 'close' | 'tight' | 'loose';
export type Range = [number, number];

export type SizeRow = { label: string } & Partial<Record<ZoneName, Range>>;
export type SizeChart = {
  measures: 'body' | 'garment';
  stretch: Stretch;
  unit: 'cm';
  sizes: SizeRow[];
};

export type BodyCm = Record<ZoneName, number>;
export type TryOnPhoto = {
  id: string;
  bytes: number;
  width: number;
  height: number;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  /** Supplied by the photo check. This function does not look at pixels. */
  onePersonFacing: true;
  /** Private JPEG. Never included in a partner response. */
  dataUrl?: string;
};

export type FitRecord = {
  heightCm: number;
  body: BodyCm;
  photo: TryOnPhoto | null;
};

const STRETCH_CM: Record<Stretch, number> = { none: 0, low: 1.5, medium: 3, high: 5 };

export function parseChart(input: unknown): SizeChart {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Chart must be an object.');
  const raw = input as Record<string, unknown>;
  if (raw.measures !== 'body' && raw.measures !== 'garment') throw new Error('measures must be body or garment.');
  if (raw.unit !== 'cm') throw new Error('unit must be cm.');
  if (!STRETCHES.includes(raw.stretch as Stretch)) throw new Error('stretch must be none, low, medium, or high.');
  if (!Array.isArray(raw.sizes) || raw.sizes.length < 2 || raw.sizes.length > 16) throw new Error('A chart needs 2 to 16 sizes.');
  const seen = new Set<string>();
  const sizes = raw.sizes.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Each size must be an object.');
    const size = row as Record<string, unknown>;
    const label = typeof size.label === 'string' ? size.label.trim() : '';
    if (!label || label.length > 12 || seen.has(label)) throw new Error('Each size needs its own label.');
    seen.add(label);
    const parsed: SizeRow = { label };
    let zones = 0;
    for (const name of ZONE_NAMES) {
      if (size[name] === undefined) continue;
      parsed[name] = range(size[name], name);
      zones += 1;
    }
    if (zones === 0) throw new Error(`${label} needs at least one zone.`);
    return parsed;
  });
  return { measures: raw.measures, stretch: raw.stretch as Stretch, unit: 'cm', sizes };
}

function range(value: unknown, name: string): Range {
  if (!Array.isArray(value) || value.length !== 2) throw new Error(`${name} must be [low, high] in centimetres.`);
  const [low, high] = value;
  if (typeof low !== 'number' || typeof high !== 'number' || !Number.isFinite(low) || !Number.isFinite(high)) {
    throw new Error(`${name} must be finite numbers.`);
  }
  if (low < 30 || high > 220 || high < low + 1) throw new Error(`${name} range is not a usable garment span.`);
  return [Math.round(low * 10) / 10, Math.round(high * 10) / 10];
}

/** A product chart wins. No chart at either level cannot produce a size. */
export function chartFor(product: SizeChart | null, brandDefault: SizeChart | null): SizeChart | null {
  return product ?? brandDefault;
}

export function replaceTryOnPhoto(record: FitRecord, photo: TryOnPhoto): FitRecord {
  if (photo.onePersonFacing !== true) throw new Error('The photo must show one person facing the camera.');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.mimeType)) throw new Error('Use a JPEG, PNG, or WebP photo.');
  if (photo.bytes < 20_000 || photo.bytes > 8_000_000) throw new Error('Photo must be between 20 KB and 8 MB.');
  if (photo.width < 480 || photo.height < 720 || photo.height > 4000 || photo.width > 4000) {
    throw new Error('Photo must include the body from shoulders to hips.');
  }
  if (photo.height <= photo.width) throw new Error('Use an upright photo.');
  if (photo.dataUrl !== undefined && (!photo.dataUrl.startsWith('data:image/jpeg;base64,') || photo.dataUrl.length > 1_500_000)) {
    throw new Error('Photo is too large.');
  }
  return { heightCm: record.heightCm, body: { ...record.body }, photo };
}

export type ZoneReadout = { name: ZoneName; fit: FitWord };
export type SelectedSizeReadout = {
  productId: string;
  selectedSize: string;
  recommendedSize: string;
  zones: ZoneReadout[];
  preview: 'style_only';
};

/** Score the size the shopper clicked. The picture does not change with that size. */
export function readoutForSelectedSize(productId: string, chart: SizeChart, body: BodyCm, selectedLabel: string): SelectedSizeReadout {
  const selected = chart.sizes.find((size) => size.label === selectedLabel);
  if (!selected) throw new Error('That size is not on this chart.');
  const zones = zonesFor(chart, body, selected);
  if (zones.length === 0) throw new Error('The chart and the body have no zone in common.');
  let best = chart.sizes[0];
  let bestScore = Infinity;
  for (const size of chart.sizes) {
    const score = zonesFor(chart, body, size).reduce((total, zone) => total + penalty(zone.fit), 0);
    if (score < bestScore) {
      best = size;
      bestScore = score;
    }
  }
  return {
    productId,
    selectedSize: selected.label,
    recommendedSize: best.label,
    zones,
    preview: 'style_only',
  };
}

function zonesFor(chart: SizeChart, body: BodyCm, size: SizeRow): ZoneReadout[] {
  return ZONE_NAMES.flatMap((name) => {
    const span = size[name];
    if (!span) return [];
    return [{ name, fit: chart.measures === 'body' ? fitBody(body[name], span, chart.stretch) : fitGarment(body[name], span, chart.stretch) }];
  });
}

function fitBody(body: number, [low, high]: Range, stretch: Stretch): FitWord {
  const pad = STRETCH_CM[stretch];
  if (body < low - pad) return 'loose';
  if (body > high + pad) return 'tight';
  if (body < low || body > high) return 'close';
  return 'good';
}

function fitGarment(body: number, [low, high]: Range, stretch: Stretch): FitWord {
  const ease = (low + high) / 2 - body;
  const pad = STRETCH_CM[stretch];
  if (ease < 2 - pad - 3) return 'tight';
  if (ease < 2 - pad) return 'close';
  if (ease <= 9 + pad) return 'good';
  return 'loose';
}

function penalty(fit: FitWord): number {
  if (fit === 'good') return 0;
  if (fit === 'close') return 1;
  if (fit === 'loose') return 2;
  return 3;
}

/** The partner response. Body centimetres and the photograph are intentionally absent. */
export function partnerResult(
  readout: SelectedSizeReadout | null,
  sizesEnabled: boolean,
): { status: 'research' | 'ready' | 'unsure'; productId?: string; size?: string; selectedSize?: string; zones?: ZoneReadout[]; preview?: 'style_only' } {
  if (!sizesEnabled) return { status: 'research' };
  if (!readout) return { status: 'unsure' };
  return {
    status: 'ready',
    productId: readout.productId,
    size: readout.recommendedSize,
    selectedSize: readout.selectedSize,
    zones: readout.zones,
    preview: 'style_only',
  };
}
