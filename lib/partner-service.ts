import { randomBytes } from 'node:crypto';
import {
  chartFor,
  parseChart,
  partnerResult,
  readoutForSelectedSize,
  replaceTryOnPhoto,
  type BodyCm,
  type FitRecord,
  type SelectedSizeReadout,
  type SizeChart,
  type TryOnPhoto,
  type ZoneReadout,
} from './partner-fit';

export class PartnerError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'PartnerError';
  }
}

export interface PartnerStorage {
  chart(product: string): SizeChart | null | Promise<SizeChart | null>;
  putChart(product: string, chart: SizeChart): void | Promise<void>;
  session(id: string): Session | undefined | Promise<Session | undefined>;
  byCode(code: string): Session | undefined | Promise<Session | undefined>;
  save(session: Session): void | Promise<void>;
}
export type Session = {
  garment?: string;
  /** Shopper-facing product title supplied by the brand; falls back to productId. */
  productName?: string;
  id: string;
  productId: string;
  returnUrl: string;
  scanToken: string;
  createdAt: number;
  fit: FitRecord | null;
  resultCode: string | null;
  resultExpiresAt: number | null;
  resultUsed: boolean;
};

export type PublicResult = {
  status: 'research' | 'ready' | 'unsure';
  productId?: string;
  size?: string;
  selectedSize?: string;
  zones?: ZoneReadout[];
  preview?: 'style_only';
};

const FIVE_MINUTES = 5 * 60 * 1000;
const THIRTY_MINUTES = 30 * 60 * 1000;
const PUBLIC_KEYS = new Set(['status', 'productId', 'size', 'selectedSize', 'zones', 'preview']);

export type PartnerApi = ReturnType<typeof createPartnerApi>;

export function createPartnerApi(options: {
  partnerKey: string;
  allowedReturnOrigins: string[];
  sizesEnabled?: boolean;
  now?: () => number;
  codeTtlMs?: number;
  storage?: PartnerStorage;
  sessionTtlMs?: number;
}) {
  if (options.partnerKey.length < 16) throw new Error('Partner key is too short.');
  const origins = new Set(options.allowedReturnOrigins);
  if (origins.size === 0) throw new Error('At least one return origin is required.');
  const now = options.now ?? Date.now;
  const codeTtlMs = options.codeTtlMs ?? FIVE_MINUTES;
  const sessionTtlMs = options.sessionTtlMs ?? THIRTY_MINUTES;
  let sizesEnabled = options.sizesEnabled ?? false;
  let defaultChart: SizeChart | null = null;
  const products = new Map<string, SizeChart>();
  const sessions = new Map<string, Session>();

  const db: PartnerStorage = options.storage ?? {
    chart: (p) => p === '' ? defaultChart : products.get(p) ?? null,
    putChart: (p,c) => { if (p === '') defaultChart=c; else products.set(p,c); },
    session: id => sessions.get(id), byCode: code => [...sessions.values()].find(s => s.resultCode === code),
    save: s => { sessions.set(s.id,s); },
  };

  function requirePartner(key: string) {
    if (key !== options.partnerKey) throw new PartnerError('Not authorized.', 401);
  }

  async function sessionByScan(sessionId: string, scanToken: string): Promise<Session> {
    const session = await db.session(sessionId);
    if (!session || scanToken !== session.scanToken) throw new PartnerError('Not authorized.', 401);
    if (now() > session.createdAt + sessionTtlMs) throw new PartnerError('This scan has expired.', 410);
    return session;
  }

  async function chartForProduct(productId: string): Promise<SizeChart | null> {
    return chartFor(await db.chart(productId), await db.chart(''));
  }

  async function score(session: Session, selectedSize?: string): Promise<SelectedSizeReadout | null> {
    if (!session.fit) throw new PartnerError('The scan is not complete.', 409);
    const chart = await chartForProduct(session.productId);
    if (!chart) return null;
    const selected = selectedSize ?? recommendedLabel(session.productId, chart, session.fit.body);
    try {
      return readoutForSelectedSize(session.productId, chart, session.fit.body, selected);
    } catch (error) {
      throw new PartnerError(error instanceof Error ? error.message : 'Bad size.', 400);
    }
  }

  function publish(readout: SelectedSizeReadout | null): PublicResult {
    const result = partnerResult(readout, sizesEnabled);
    for (const key of Object.keys(result)) {
      if (!PUBLIC_KEYS.has(key)) throw new Error(`Partner response contained ${key}.`);
    }
    return result;
  }

  return {
    setSizesEnabled(enabled: boolean) {
      sizesEnabled = enabled;
    },
    async putDefaultChart(key: string, input: unknown) {
      requirePartner(key);
      await db.putChart('', parseChart(input));
    },
    async putProductChart(key: string, productId: string, input: unknown) {
      requirePartner(key);
      await db.putChart(productIdCheck(productId), parseChart(input));
    },
    async context(id: string, token: string) {
      const s=await sessionByScan(id,token);
      return { product: s.productName ?? s.productId, merchant: new URL(s.returnUrl).host, garment: s.garment };
    },
    async createSession(key: string, input: { productId?: unknown; returnUrl?: unknown; garmentUrl?: unknown; productName?: unknown }) {
      requirePartner(key);
      const productId = productIdCheck(input.productId);
      const returnUrl = returnUrlCheck(input.returnUrl, origins);
      const session: Session = {
        id: token(),
        productId,
        returnUrl,
        scanToken: token(),
        createdAt: now(),
        fit: null,
        resultCode: null,
        resultExpiresAt: null,
        resultUsed: false,
      };
      if (input.productName !== undefined) session.productName = displayName(input.productName, 'product name');
      if (input.garmentUrl !== undefined) {
        session.garment = returnUrlCheck(input.garmentUrl, origins);
        if (!session.garment.startsWith('https://')) throw new PartnerError('Garment must use HTTPS.',400);
      }
      await db.save(session);
      return { sessionId: session.id, scanToken: session.scanToken, scanPath: `/s/${session.id}#token=${session.scanToken}` };
    },
    async completeMeasurement(sessionId: string, scanToken: string, input: unknown) {
      const session = await sessionByScan(sessionId, scanToken);
      if (session.fit) throw new PartnerError('This scan is already measured.', 409);
      session.fit = parseFit(input);
      session.resultCode = token();
      session.resultExpiresAt = now() + codeTtlMs;
      await db.save(session);
      const url = new URL(session.returnUrl);
      url.searchParams.set('result_code', session.resultCode);
      return { resultCode: session.resultCode, redirectUrl: url.toString() };
    },
    async preview(sessionId: string, scanToken: string, selectedSize?: string): Promise<PublicResult> {
      return publish(await score(await sessionByScan(sessionId, scanToken), selectedSize));
    },
    async replacePhoto(sessionId: string, scanToken: string, photo: TryOnPhoto) {
      const session = await sessionByScan(sessionId, scanToken);
      if (!session.fit) throw new PartnerError('The scan is not complete.', 409);
      const before = session.fit.body;
      session.fit = replaceTryOnPhoto(session.fit, photo);
      if (session.fit.body.chest !== before.chest || session.fit.body.waist !== before.waist || session.fit.body.hips !== before.hips) {
        throw new Error('Replacing the photo changed the measurements.');
      }
      await db.save(session);
      return { replaced: true as const };
    },
    async exchangeResult(key: string, input: { resultCode?: unknown; selectedSize?: unknown }): Promise<PublicResult> {
      requirePartner(key);
      const code = typeof input.resultCode === 'string' ? input.resultCode : '';
      const session = await db.byCode(code);
      if (!session || session.resultUsed || now() > (session.resultExpiresAt ?? 0)) {
        throw new PartnerError('This result has expired.', 410);
      }
      const selected = input.selectedSize === undefined ? undefined : selectedSizeCheck(input.selectedSize);
      let readout: SelectedSizeReadout | null;
      try {
        readout = await score(session, selected);
      } catch (error) {
        if (error instanceof PartnerError && error.status === 400) throw error;
        throw error;
      }
      session.resultUsed = true;
      await db.save(session);
      return publish(readout);
    },
  };
}

function recommendedLabel(productId: string, chart: SizeChart, body: BodyCm): string {
  return readoutForSelectedSize(productId, chart, body, chart.sizes[0].label).recommendedSize;
}

function token(): string {
  return randomBytes(32).toString('hex');
}

/** Plain text shown to shoppers: 1–80 characters, no control characters or markup brackets. */
export function displayName(value: unknown, what: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 80 || /[\u0000-\u001f\u007f<>]/.test(text)) throw new PartnerError(`Bad ${what}.`, 400);
  return text;
}

function productIdCheck(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)) {
    throw new PartnerError('Bad product id.', 400);
  }
  return value;
}

function returnUrlCheck(value: unknown, origins: Set<string>): string {
  let url: URL;
  try {
    url = new URL(typeof value === 'string' ? value : '');
  } catch {
    throw new PartnerError('Bad return address.', 400);
  }
  if (url.username || url.password || url.hash || !origins.has(url.origin)) {
    throw new PartnerError('Return address is not allowed.', 400);
  }
  return url.toString();
}

function selectedSizeCheck(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 .+/-]{0,11}$/.test(value)) {
    throw new PartnerError('Bad size.', 400);
  }
  return value;
}

export function parseFit(input: unknown): FitRecord {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PartnerError('Bad measurement.', 400);
  const raw = input as Record<string, unknown>;
  const body: BodyCm = {
    chest: centimetres(raw.chestCm, 50, 180, 'chest'),
    waist: centimetres(raw.waistCm, 40, 180, 'waist'),
    hips: centimetres(raw.hipsCm, 50, 200, 'hips'),
  };
  const heightCm = centimetres(raw.heightCm, 120, 220, 'height');
  if (raw.photo === undefined) return { heightCm, body, photo: null };
  try {
    return replaceTryOnPhoto({ heightCm, body, photo: null }, photoCheck(raw.photo));
  } catch (error) {
    throw new PartnerError(error instanceof Error ? error.message : 'Bad photo.', 400);
  }
}

function centimetres(value: unknown, low: number, high: number, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high) {
    throw new PartnerError(`${name} is out of range.`, 400);
  }
  return Math.round(value * 10) / 10;
}

function photoCheck(value: unknown): TryOnPhoto {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PartnerError('Bad photo.', 400);
  const raw = value as Record<string, unknown>;
  if (raw.onePersonFacing !== true) throw new PartnerError('The photo must show one person facing the camera.', 400);
  if (raw.mimeType !== 'image/jpeg' && raw.mimeType !== 'image/png' && raw.mimeType !== 'image/webp') {
    throw new PartnerError('Use a JPEG, PNG, or WebP photo.', 400);
  }
  const dataUrl = typeof raw.dataUrl === 'string' ? raw.dataUrl : undefined;
  if (dataUrl !== undefined && (!dataUrl.startsWith('data:image/jpeg;base64,') || dataUrl.length > 1_500_000)) {
    throw new PartnerError('Photo is too large.', 400);
  }
  return {
    id: token(),
    bytes: centimetres(raw.bytes, 20_000, 8_000_000, 'photo'),
    width: centimetres(raw.width, 480, 4000, 'photo'),
    height: centimetres(raw.height, 720, 4000, 'photo'),
    mimeType: raw.mimeType,
    onePersonFacing: true,
    ...(dataUrl ? { dataUrl } : {}),
  };
}
