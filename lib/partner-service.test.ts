import sharp from 'sharp';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { handlePartner, PartnerConfigError } from './partner-http';
import { createPartnerApi, PartnerError } from './partner-service';
import { readoutForSelectedSize, type SizeChart } from './partner-fit';

async function fixturePhoto() {
  const jpeg=await sharp(randomBytes(480*720*3),{raw:{width:480,height:720,channels:3}}).jpeg().toBuffer();
  return 'data:image/jpeg;base64,'+jpeg.toString('base64');
}
const KEY = 'partner-test-key-0001';
const ORIGIN = 'https://shop.example';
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
const body = { heightCm: 162, chestCm: 91.3, waistCm: 74.2, hipsCm: 98.4 };

function api(overrides: Partial<Parameters<typeof createPartnerApi>[0]> = {}) {
  let time = 1_700_000_000_000;
  const service = createPartnerApi({
    partnerKey: KEY,
    allowedReturnOrigins: [ORIGIN],
    now: () => time,
    ...overrides,
  });
  return { service, at: (value: number) => { time = value; }, time: () => time };
}

function call(service: ReturnType<typeof createPartnerApi>, method: string, path: string, key: string, payload?: unknown) {
  return handlePartner(new Request(`https://fitcheck.test${path}`, {
    method,
    headers: { authorization: `Bearer ${key}` },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }), service);
}

async function measured(service: ReturnType<typeof createPartnerApi>, productId = 'blouse-441') {
  await call(service, 'PUT', '/v1/charts/default', KEY, chart);
  const created = await call(service, 'POST', '/v1/sessions', KEY, { productId, returnUrl: `${ORIGIN}/blouse?colour=red` });
  const session = await created.json() as { sessionId: string; scanToken: string };
  const done = await call(service, 'POST', `/v1/sessions/${session.sessionId}/measurement`, session.scanToken, body);
  const measurement = await done.json() as { resultCode: string; redirectUrl: string };
  return { session, measurement, created, done };
}

describe('partner API', () => {
  it('stores a product chart over the brand default and still hides centimetres', async () => {
    const { service } = api({ sizesEnabled: true });
    const { session, measurement } = await measured(service);
    const override = {
      ...chart,
      sizes: [
        { label: 'S', chest: [70, 80], waist: [64, 70] },
        { label: 'M', chest: [80, 86], waist: [71, 77] },
        { label: 'L', chest: [87, 93], waist: [78, 86] },
      ],
    };
    expect((await call(service, 'PUT', '/v1/products/blouse-441/chart', KEY, override)).status).toBe(200);
    const result = await call(service, 'POST', '/v1/results', KEY, { resultCode: measurement.resultCode, selectedSize: 'M' });
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('no-store');
    const json = await result.json();
    expect(json).toMatchObject({ status: 'ready', productId: 'blouse-441', size: 'L', selectedSize: 'M', preview: 'style_only' });
    expect(json.zones).toEqual([{ name: 'chest', fit: 'tight' }, { name: 'waist', fit: 'good' }]);
    expect(JSON.stringify(json)).not.toContain('91.3');
    expect(measurement.redirectUrl).toContain('colour=red');
    expect(measurement.redirectUrl).toContain(`result_code=${measurement.resultCode}`);
    expect(measurement.resultCode).not.toBe(session.sessionId);
  });

  it('returns research until sizing is switched on, then the same stored body', async () => {
    const { service } = api();
    const { session, measurement } = await measured(service);
    const hidden = await call(service, 'POST', `/v1/sessions/${session.sessionId}/preview`, session.scanToken, { selectedSize: 'L' });
    expect(await hidden.json()).toEqual({ status: 'research' });
    service.setSizesEnabled(true);
    const shown = await call(service, 'POST', `/v1/sessions/${session.sessionId}/preview`, session.scanToken, { selectedSize: 'L' });
    expect(await shown.json()).toMatchObject({ status: 'ready', size: 'M', selectedSize: 'L' });
    const exchanged = await call(service, 'POST', '/v1/results', KEY, { resultCode: measurement.resultCode });
    expect(await exchanged.json()).toMatchObject({ status: 'ready', size: 'M', selectedSize: 'M' });
  });

  it('replaces the try-on photo without moving the selected-size readout', async () => {
    const { service } = api({ sizesEnabled: true });
    const { session } = await measured(service);
    const before = await (await call(service, 'POST', `/v1/sessions/${session.sessionId}/preview`, session.scanToken, { selectedSize: 'L' })).json();
    const photo = { bytes: 400_000, width: 768, height: 1152, mimeType: 'image/jpeg', onePersonFacing: true, dataUrl:await fixturePhoto() };
    expect((await call(service, 'POST', `/v1/sessions/${session.sessionId}/photo`, session.scanToken, photo)).status).toBe(200);
    const after = await (await call(service, 'POST', `/v1/sessions/${session.sessionId}/preview`, session.scanToken, { selectedSize: 'L' })).json();
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).not.toContain('1152');
  });

  it('rejects a second measurement, a reused code, and a bad size without burning the code', async () => {
    const { service } = api({ sizesEnabled: true });
    const { session, measurement } = await measured(service);
    expect((await call(service, 'POST', `/v1/sessions/${session.sessionId}/measurement`, session.scanToken, body)).status).toBe(409);
    expect((await call(service, 'POST', '/v1/results', KEY, { resultCode: measurement.resultCode, selectedSize: 'XXL' })).status).toBe(400);
    expect((await call(service, 'POST', '/v1/results', KEY, { resultCode: measurement.resultCode, selectedSize: 'S' })).status).toBe(200);
    expect((await call(service, 'POST', '/v1/results', KEY, { resultCode: measurement.resultCode })).status).toBe(410);
  });

  it('expires the result and the scan on the injected clock', async () => {
    const clock = api({ sizesEnabled: true, codeTtlMs: 1_000, sessionTtlMs: 5_000 });
    const { session, measurement } = await measured(clock.service);
    clock.at(clock.time() + 1_001);
    expect((await call(clock.service, 'POST', '/v1/results', KEY, { resultCode: measurement.resultCode })).status).toBe(410);
    clock.at(clock.time() + 5_000);
    expect((await call(clock.service, 'POST', `/v1/sessions/${session.sessionId}/preview`, session.scanToken, {})).status).toBe(410);
  });

  it('keeps the brand key and the scan token from using each other', async () => {
    const { service } = api();
    const { session, measurement } = await measured(service);
    expect((await call(service, 'POST', `/v1/sessions/${session.sessionId}/measurement`, KEY, body)).status).toBe(401);
    expect((await call(service, 'PUT', '/v1/charts/default', session.scanToken, chart)).status).toBe(401);
    expect((await call(service, 'POST', '/v1/results', session.scanToken, { resultCode: measurement.resultCode })).status).toBe(401);
    expect((await call(service, 'POST', '/v1/results', KEY, { resultCode: session.scanToken })).status).toBe(410);
  });

  it('shows the brand-supplied product title to the shopper and rejects markup or empty titles', async () => {
    const { service } = api();
    const made = await (await call(service, 'POST', '/v1/sessions', KEY, { productId: 'kurta-001', productName: '  Cotton straight kurta ', returnUrl: `${ORIGIN}/kurta` })).json() as { sessionId: string; scanToken: string };
    expect(await service.context(made.sessionId, made.scanToken)).toMatchObject({ product: 'Cotton straight kurta', merchant: 'shop.example' });
    for (const productName of ['', '<script>', 'x'.repeat(81), 42]) {
      expect((await call(service, 'POST', '/v1/sessions', KEY, { productId: 'kurta-001', productName, returnUrl: `${ORIGIN}/kurta` })).status).toBe(400);
    }
    const plain = await (await call(service, 'POST', '/v1/sessions', KEY, { productId: 'kurta-001', returnUrl: `${ORIGIN}/kurta` })).json() as { sessionId: string; scanToken: string };
    expect((await service.context(plain.sessionId, plain.scanToken)).product).toBe('kurta-001');
  });

  it('blocks a return address outside the allowed origin', async () => {
    const { service } = api();
    const rejected = [
      'https://shop.example.evil.test/blouse',
      'https://evil.test/shop.example',
      'javascript:alert(1)',
      'https://user:pass@shop.example/blouse',
      `${ORIGIN}/blouse#token`,
    ];
    for (const returnUrl of rejected) {
      expect((await call(service, 'POST', '/v1/sessions', KEY, { productId: 'blouse-441', returnUrl })).status).toBe(400);
    }
    expect((await call(service, 'POST', '/v1/sessions', KEY, { productId: '../admin', returnUrl: `${ORIGIN}/blouse` })).status).toBe(400);
  });

  it('returns unsure when neither chart exists and rejects malformed charts', async () => {
    const { service } = api({ sizesEnabled: true });
    const created = await call(service, 'POST', '/v1/sessions', KEY, { productId: 'blouse-441', returnUrl: `${ORIGIN}/blouse` });
    const session = await created.json() as { sessionId: string; scanToken: string; scanPath: string };
    expect(session.scanPath).toBe(`/s/${session.sessionId}#token=${session.scanToken}`);
    const done = await call(service, 'POST', `/v1/sessions/${session.sessionId}/measurement`, session.scanToken, body);
    const measurement = await done.json() as { resultCode: string };
    expect(await (await call(service, 'POST', '/v1/results', KEY, { resultCode: measurement.resultCode })).json()).toEqual({ status: 'unsure' });
    expect((await call(service, 'PUT', '/v1/charts/default', KEY, { ...chart, measures: 'flat' })).status).toBe(400);
    expect((await call(service, 'PUT', '/v1/charts/default', KEY, { ...chart, sizes: [chart.sizes[0]] })).status).toBe(400);
  });

  it('rejects photos that are not one upright person and bad requests', async () => {
    const { service } = api();
    const { session } = await measured(service);
    const landscape = { bytes: 400_000, width: 1200, height: 900, mimeType: 'image/jpeg', onePersonFacing: true };
    expect((await call(service, 'POST', `/v1/sessions/${session.sessionId}/photo`, session.scanToken, landscape)).status).toBe(400);
    expect((await call(service, 'POST', `/v1/sessions/${session.sessionId}/photo`, session.scanToken, { ...landscape, width: 768, height: 768 })).status).toBe(400);
    expect((await handlePartner(new Request('https://fitcheck.test/v1/sessions', { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: '{' }), service)).status).toBe(400);
    expect((await call(service, 'POST', '/v1/missing', KEY, {})).status).toBe(404);
    expect((await handlePartner(new Request('https://fitcheck.test/v1/results', { method: 'POST' }), service)).status).toBe(401);
    expect((await handlePartner(new Request('https://fitcheck.test/v1/results'), new PartnerConfigError())).status).toBe(503);
  });

  it('scores every in-range body as good and the garment ease boundaries exactly', () => {
    for (let chest = 87; chest <= 93; chest += 0.5) {
      for (const waist of [71, 74, 77]) {
        const readout = readoutForSelectedSize('blouse-441', chart, { chest, waist, hips: 98 }, 'M');
        expect(readout.zones.every((zone) => zone.fit === 'good')).toBe(true);
        expect(readout.recommendedSize).toBe('M');
      }
    }
    const garment: SizeChart = { measures: 'garment', stretch: 'none', unit: 'cm', sizes: [{ label: 'M', chest: [100, 100] }, { label: 'L', chest: [108, 108] }] };
    const fit = (chest: number) => readoutForSelectedSize('shirt', garment, { chest, waist: 70, hips: 90 }, 'M').zones[0].fit;
    expect(fit(102)).toBe('tight');
    expect(fit(101)).toBe('close');
    expect(fit(98)).toBe('good');
    expect(fit(91)).toBe('good');
    expect(fit(90)).toBe('loose');
  });

  it('does not let the service constructor accept a short key or no return origin', () => {
    expect(() => createPartnerApi({ partnerKey: 'short', allowedReturnOrigins: [ORIGIN] })).toThrow(/too short/);
    expect(() => createPartnerApi({ partnerKey: KEY, allowedReturnOrigins: [] })).toThrow(/return origin/);
    expect(() => { throw new PartnerError('nope', 401); }).toThrow(PartnerError);
  });

  it('accepts the scan payload and never returns the photo or the centimetres', async () => {
    const { service } = api({ sizesEnabled: true });
    await call(service, 'PUT', '/v1/charts/default', KEY, chart);
    const created = await call(service, 'POST', '/v1/sessions', KEY, { productId: 'blouse-441', returnUrl: `${ORIGIN}/blouse` });
    const session = await created.json() as { sessionId: string; scanToken: string };
    const dataUrl = await fixturePhoto();
    const payload = {
      ...body,
      photo: { bytes: 400_000, width: 768, height: 1152, mimeType: 'image/jpeg', onePersonFacing: true, dataUrl },
    };
    const done = await call(service, 'POST', `/v1/sessions/${session.sessionId}/measurement`, session.scanToken, payload);
    expect(done.status).toBe(201);
    const measurement = await done.json() as { resultCode: string };
    const preview = await (await call(service, 'POST', `/v1/sessions/${session.sessionId}/preview`, session.scanToken, { selectedSize: 'M' })).json();
    const result = await (await call(service, 'POST', '/v1/results', KEY, { resultCode: measurement.resultCode, selectedSize: 'M' })).json();
    for (const json of [preview, result]) {
      const text = JSON.stringify(json);
      expect(text).not.toContain('data:image');
      expect(text).not.toContain('91.3');
      expect(text).not.toContain('74.2');
      expect(text).not.toContain('98.4');
      expect(text).not.toContain('162');
    }
  });
});
