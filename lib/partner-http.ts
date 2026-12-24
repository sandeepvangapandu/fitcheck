import { PartnerError, type PartnerApi } from './partner-service';
import sharp from 'sharp';
import { cleanImage } from './passport/profiles';
import { readInput as body } from './passport/input';
import type { TryOnPhoto } from './partner-fit';

export async function handlePartner(request: Request, api: PartnerApi | PartnerConfigError): Promise<Response> {
  if (api instanceof PartnerConfigError) return json({ error: api.message }, 503);
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '') || '/';
  try {
    const key = bearer(request);
    if (request.method === 'PUT' && path === '/v1/charts/default') {
      await api.putDefaultChart(key, await body(request));
      return json({ stored: 'default' }, 200);
    }
    const product = path.match(/^\/v1\/products\/([^/]+)\/chart$/);
    if (request.method === 'PUT' && product) {
      await api.putProductChart(key, decodeURIComponent(product[1]), await body(request));
      return json({ stored: 'product' }, 200);
    }
    if (request.method === 'POST' && path === '/v1/sessions') {
      const raw = await body(request);
      const record = object(raw);
      return json(await api.createSession(key, { productId: record.productId, returnUrl: record.returnUrl, garmentUrl: record.garmentUrl, productName: record.productName }), 201);
    }
    const session = path.match(/^\/v1\/sessions\/([^/]+)\/(measurement|photo|preview)$/);
    if (request.method === 'POST' && session) {
      const sessionId = decodeURIComponent(session[1]);
      await api.context(sessionId,key);
      const raw = await body(request);
      if (session[2] === 'measurement') {
        const input=object(raw);
        if(input.photo!==undefined) input.photo=await photo(input.photo);
        return json(await api.completeMeasurement(sessionId, key, input), 201);
      }
      if (session[2] === 'photo') return json(await api.replacePhoto(sessionId, key, await photo(raw)), 200);
      const record = object(raw);
      const selected = record.selectedSize === undefined ? undefined : String(record.selectedSize);
      return json(await api.preview(sessionId, key, selected), 200);
    }
    if (request.method === 'POST' && path === '/v1/results') {
      const record = object(await body(request));
      return json(await api.exchangeResult(key, { resultCode: record.resultCode, selectedSize: record.selectedSize }), 200);
    }
    return json({ error: 'Not found.' }, 404);
  } catch (error) {
    if (error instanceof PartnerError) return json({ error: error.message }, error.status);
    if (error instanceof Error && /Chart|size|Photo|photo|range|measures|unit|stretch/.test(error.message)) {
      return json({ error: error.message }, 400);
    }
    throw error;
  }
}

export class PartnerConfigError extends Error {
  constructor() {
    super('Partner API is not configured.');
    this.name = 'PartnerConfigError';
  }
}

function bearer(request: Request): string {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer ([A-Za-z0-9_-]{16,256})$/.exec(header);
  if (!match) throw new PartnerError('Not authorized.', 401);
  return match[1];
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PartnerError('Bad JSON.', 400);
  return value as Record<string, unknown>;
}

async function photo(value: unknown): Promise<TryOnPhoto> {
  const input=object(value);
  if(input.onePersonFacing!==true) throw new PartnerError('Use a front-facing person photo.',400);
  const dataUrl=await cleanImage(input.dataUrl,true);
  const bytes=Buffer.from(dataUrl.slice(dataUrl.indexOf(',')+1),'base64');
  const meta=await sharp(bytes).metadata();
  return {id:crypto.randomUUID(),bytes:bytes.length,width:meta.width,height:meta.height,mimeType:'image/jpeg',onePersonFacing:true,dataUrl};
}

function json(value: unknown, status: number): Response {
  return Response.json(value, { status, headers: { 'cache-control': 'no-store' } });
}
