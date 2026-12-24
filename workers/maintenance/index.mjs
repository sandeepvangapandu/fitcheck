// One scheduler, no public handler, no shopper payloads. Store MAINTENANCE_KEY as a Worker secret.
export async function tick(env, fetcher = fetch) {
  const origin = new URL(env.FITCHECK_ORIGIN);
  if (origin.protocol !== 'https:' || origin.origin !== env.FITCHECK_ORIGIN || !env.MAINTENANCE_KEY) {
    throw new Error('Configure a canonical HTTPS Fitcheck origin and the maintenance credential.');
  }
  const r = await fetcher(new URL('/api/fit/maintenance', origin), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(110000),
    headers: { authorization: 'Bearer ' + env.MAINTENANCE_KEY },
  });
  if (!r.ok) throw new Error(`Fitcheck maintenance HTTP ${r.status}`);
  const {checked, accepted, needsReview, unknownSubmissions} = await r.json();
  for (const n of [checked, accepted, needsReview, unknownSubmissions]) {
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid maintenance acknowledgment.');
  }
  if (needsReview || unknownSubmissions) throw new Error(`Reconcile ${needsReview} billing events and ${unknownSubmissions} render submissions.`);
  return {checked, accepted};
}
const maintenanceWorker = { async scheduled(_controller, env, ctx) { ctx.waitUntil(tick(env)); } };
export default maintenanceWorker;
