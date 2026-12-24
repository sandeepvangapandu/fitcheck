import { brands, partnerResponse } from './partner-runtime';

/** A stand-in partner store served from the Fitcheck origin, using the public partner API like any brand would. */
export const DEMO_PRODUCT = {
  id: 'kurta-001',
  name: 'Cotton straight kurta',
  price: '₹1,499',
  chart: {
    measures: 'body', stretch: 'low', unit: 'cm',
    sizes: [
      { label: 'S', chest: [86, 91], waist: [71, 76] },
      { label: 'M', chest: [92, 97], waist: [77, 82] },
      { label: 'L', chest: [98, 103], waist: [83, 88] },
      { label: 'XL', chest: [104, 110], waist: [89, 95] },
    ],
  },
} as const;

export function demoOrigin(): string | null {
  const origin = process.env.FITCHECK_ORIGIN;
  if (!origin || !(origin.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) return null;
  return origin;
}

export function stateCookie(origin: string) {
  return origin.startsWith('https:') ? '__Host-fc_demo_state' : 'fc_dev_demo_state';
}

/** Calls the partner API in-process with the demo brand's server key, exactly as a brand's backend would over HTTPS. */
export async function demoCall<T>(method: 'PUT' | 'POST', path: string, body: unknown): Promise<{ ok: boolean; status: number; data: T }> {
  const origin = demoOrigin();
  const brand = origin ? brands().find(b => b.id === 'demo' && b.origins.includes(origin)) : undefined;
  if (!origin || !brand) return { ok: false, status: 404, data: { error: 'The demo store is not configured.' } as T };
  const response = await partnerResponse(new Request(new URL(path, origin), {
    method, headers: { authorization: 'Bearer ' + brand.key, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  return { ok: response.ok, status: response.status, data: await response.json() as T };
}
