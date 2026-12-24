// Run from a trusted scheduler with server-only env. No shopper data in output.
const base = new URL(process.env.FITCHECK_ORIGIN);
const key = process.env.FITCHECK_MAINTENANCE_KEY;
if (!key || base.username || base.password || (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['127.0.0.1','localhost'].includes(base.hostname)))) throw Error('Configure the canonical Fitcheck origin and maintenance secret.');
const response = await fetch(new URL('/api/fit/maintenance',base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(100_000),headers:{authorization:'Bearer '+key}});
if(!response.ok) throw Error(`Fitcheck maintenance returned HTTP ${response.status}.`);
const {checked,accepted,needsReview,unknownSubmissions} = await response.json();
console.log(JSON.stringify({checked,accepted,needsReview,unknownSubmissions}));
if(needsReview || unknownSubmissions) process.exitCode=2;
