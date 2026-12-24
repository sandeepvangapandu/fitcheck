import { randomUUID } from 'node:crypto';
import type { Meter } from './billing';
import { DAY, fail, type Store } from './store';
export type Renderer={submit(person:string,garment:string):Promise<string>; poll(id:string):Promise<{state:'pending'|'failed'|'completed';image?:string}>};
export function renderer():Renderer {
  const key=process.env.FITCHECK_FASHN_KEY;
  if(!key || process.env.FITCHECK_RENDER_ENABLED!=='true') fail(503,'Style previews are not enabled. No try-on has been used.');
  async function call(path:string,body?:unknown) {
    const r=await fetch('https://api.fashn.ai/v1/'+path,{method:body?'POST':'GET',redirect:'error',headers:{authorization:'Bearer '+key,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15_000)});
    if(!r.ok) { if(body && r.status>=400 && r.status<500 && r.status!==408) throw new Rejected(); throw Error('Provider unavailable.'); } return r.json();
  }
  return {async submit(person,garment){const r=await call('run',{model_name:'tryon-v1.6',inputs:{model_image:person,garment_image:garment,category:'auto',mode:'balanced',num_samples:1,output_format:'jpeg',return_base64:true,moderation_level:'conservative'}}); if(typeof r.id!=='string'||!/^[-\w]{1,128}$/.test(r.id)) throw Error('No prediction ID.'); return r.id;},
    async poll(id){const r=await call('status/'+encodeURIComponent(id)); if(['failed','canceled','cancelled'].includes(r.status)) return {state:'failed'}; if(r.status!=='completed') return {state:'pending'}; const image=r.output?.[0]; return {state:'completed',image:typeof image==='string'&&image.startsWith('data:image/jpeg;base64,')?image:undefined};}};
}
class Rejected extends Error {}
type Job={id:string;owner:string;payer:string;prediction:string|null;state:string;created:number};
export async function used(db:Store,payer:string) {return (await db.one<{n:number}>("SELECT COUNT(*)::int AS n FROM jobs WHERE payer=? AND created>? AND state!='failed'",payer,db.now()-7*DAY))!.n;}
export async function startJob(db:Store,provider:Renderer,input:{owner:string;payer:string;cap:number;globalCap:number;idem:unknown;person:string;garment:string;meter?:Meter}) {
  if(typeof input.idem!=='string'||!/^[-\w]{16,80}$/.test(input.idem)) fail(400,'Missing try-on request ID.');
  const {owner,payer,cap,globalCap,idem}=input;
  const job=await db.tx(async()=>{
    // The daily ceiling spans all payers. Serialize the small reservation transaction
    // (never the render itself) before checking idempotency and both rolling counters.
    await db.lock('render-budget:global');
    const prior=await db.one<Job>('SELECT * FROM jobs WHERE owner=? AND idem=?',owner,idem); if(prior) return {id:prior.id,fresh:false};
    if(await used(db,payer)>=cap) fail(429,payer.startsWith('brand:')?'This store has used its try-on budget.':'You have used your five try-ons in the last seven days.');
    if(!Number.isSafeInteger(globalCap)||globalCap<1 || (await db.one<{n:number}>('SELECT COUNT(*)::int AS n FROM jobs WHERE created>?',db.now()-DAY))!.n>=globalCap) fail(429,'Try-ons have reached today’s service budget.');
    const id=randomUUID(); await db.run('INSERT INTO jobs(id,owner,payer,idem,created,state) VALUES(?,?,?,?,?,?)',id,owner,payer,idem,db.now(),'reserved'); if(input.meter) await db.run('INSERT INTO billing(job,customer,event) VALUES(?,?,?)',id,input.meter.customer,input.meter.event); return {id,fresh:true};
  });
  if(job.fresh){try{const prediction=await provider.submit(input.person,input.garment);await db.run("UPDATE jobs SET state='pending',prediction=? WHERE id=?",prediction,job.id);}
    catch(e){await db.run('UPDATE jobs SET state=? WHERE id=?',e instanceof Rejected?'failed':'unknown',job.id); if(e instanceof Rejected) fail(503,'The preview provider declined this request. Your weekly allowance was restored.');}}
  return {jobId:job.id};
}
export async function refreshJob(db:Store,provider:Renderer,j:Job) {
  if(!j.prediction || j.state==='failed' || db.now()-j.created>60*60_000) return {state:j.state==='reserved'&&db.now()-j.created>60_000?'unknown':j.state==='pending'&&db.now()-j.created>60*60_000?'expired':j.state};
  const result=await provider.poll(j.prediction);
  await db.run("UPDATE jobs SET state=? WHERE id=? AND state IN ('pending','reserved')",result.state,j.id);
  return result;
}
export async function pollJob(db:Store,provider:Renderer,owner:string,id:unknown) {
  const j=await db.one<Job>('SELECT * FROM jobs WHERE owner=? AND id=?',owner,typeof id==='string'?id:''); if(!j) fail(404,'Preview not found.');return refreshJob(db,provider,j);
}
export async function reconcile(db:Store,provider:Renderer) {
  const jobs=await db.all<Job>("SELECT * FROM jobs WHERE state='pending' AND created>? ORDER BY created LIMIT 60",db.now()-60*60_000);
  let checked=0;for(const j of jobs){try{await refreshJob(db,provider,j);checked++;}catch{/* Provider outage: keep the existing reservation. */}} return {checked};
}
