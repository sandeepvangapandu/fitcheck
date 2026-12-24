import {afterAll,afterEach,beforeAll,beforeEach,describe,it,expect,vi} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {Store,DAY} from './store';import {passport} from './http';import {otp} from './auth';import {renderer,startJob,used} from './render';import {service,type Brand} from '../partner-runtime';import {PartnerError} from '../partner-service';
const origin='https://fit.example', key=randomBytes(32), fit={heightCm:174,chestCm:94.2,waistCm:81,hipsCm:99};
const brands:Brand[]=['a','b'].map(id=>({id,key:`fixture-merchant-key-${id}`,origins:[`https://${id}.example`],weeklyBudget:8}));
// A fresh schema per file isolates this suite from other test files sharing the one disposable
// fixture Postgres (scripts/with-pg-fixture.py); every `it` truncates it back to empty instead.
const schema='test_passport';
let db:Store,time:number,photo:string;
const verify=vi.fn(async (_who:unknown,code?:string)=>{if(code&&code!=='123456')throw new PartnerError('Bad code',401);});
const render={submit:vi.fn(async()=>randomUUID()),poll:vi.fn(async()=>({state:'completed' as const,image:'data:image/jpeg;base64,fixture'}))};
function client(){const jar=new Map<string,string>();return {jar,async hit(action:string,body:object={},from=origin){const r=await passport(new Request(`${origin}/api/fit/${action}`,{method:'POST',headers:{origin:from,'content-type':'application/json',cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')},body:JSON.stringify(body)}),{db,origin,verify,render,globalCap:100,brands});for(const c of r.headers.getSetCookie()){const [k,v]=c.split(';')[0].split('=');jar.set(k,v);}return {status:r.status,body:await r.json(),headers:r.headers};},async login(email:string){return this.hit('verify',{contact:email,code:'123456'});},async save(name='Me'){return (await this.hit('save',{name,fit,consent:true})).body.profileId as string;}};}
async function scan(brand=brands[0]){return service(db,brand).createSession(brand.key,{productId:'shirt',returnUrl:brand.origins[0]+'/shirt',garmentUrl:brand.origins[0]+'/shirt.jpg'});}
beforeAll(async()=>{db=await Store.connect(process.env.FITCHECK_TEST_DATABASE_URL!,key,()=>time,schema);});
afterAll(async()=>{await db.close();});
beforeEach(async()=>{time=1_700_000_000_000;await db.run('TRUNCATE accounts,identities,logins,profiles,charts,scans,limits,billing,jobs CASCADE');vi.clearAllMocks();photo='data:image/jpeg;base64,'+(await sharp({create:{width:480,height:720,channels:3,background:'#999'}}).jpeg().toBuffer()).toString('base64');});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
describe('private fitting room',()=>{
 it('guest measures without OTP and brands can exchange only their own research answer',async()=>{const s=await scan();const guest=client();expect((await guest.hit('context',s)).body).toEqual({merchant:'a.example',product:'shirt',sponsored:true});const a=service(db,brands[0]);const r=await a.completeMeasurement(s.sessionId,s.scanToken,fit);await expect(service(db,brands[1]).exchangeResult(brands[1].key,r)).rejects.toThrow();expect(await a.exchangeResult(brands[0].key,r)).toEqual({status:'research'});await expect(a.exchangeResult(brands[0].key,r)).rejects.toThrow();expect(verify).not.toHaveBeenCalled();});
 it('requires verified possession; cookies are host-only, private and session rotates on login',async()=>{const c=client();expect((await c.hit('verify',{contact:'a@b.example',code:'000000'})).status).toBe(401);const ok=await c.login('a@b.example');expect(ok.headers.get('set-cookie')).toMatch(/__Host-fc_login=.*HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/);const stale=client();stale.jar.set('__Host-fc_login',c.jar.get('__Host-fc_login')!);await c.login('a@b.example');expect((await stale.hit('state')).body.signedIn).toBe(false);expect((await c.hit('state')).headers.get('cache-control')).toContain('no-store');});
 it('requires same-origin JSON and throttles sends and verification',async()=>{const c=client();expect((await c.hit('send',{contact:'x@y.test'},'https://b.example')).status).toBe(403);expect((await c.hit('send',{contact:'x@y.test'})).status).toBe(200);expect((await c.hit('send',{contact:'x@y.test'})).status).toBe(429);for(let i=0;i<10;i++)await c.hit('verify',{contact:'x@y.test',code:'000000'});expect((await c.login('x@y.test')).status).toBe(429);});
 it('refuses OTP outright when the deployment is configured Google-only',async()=>{vi.stubEnv('FITCHECK_LOGIN_MODE','google');const c=client();expect((await c.hit('send',{contact:'x@y.test'})).status).toBe(403);expect((await c.hit('verify',{contact:'x@y.test',code:'123456'})).status).toBe(403);expect(verify).not.toHaveBeenCalled();});
 it('never gives a recycled number the existing fit; recovery works and phone-only inactivity purges it',async()=>{const c=client();const first=await c.login('+15555550101');await c.save();const other=client();expect((await other.login('+15555550101')).status).toBe(403);expect((await other.hit('verify',{contact:'+15555550101',code:'123456',recovery:first.body.recovery})).status).toBe(200);expect((await other.hit('state')).body.profiles).toHaveLength(1);time+=90*DAY;expect((await other.login('+15555550101')).status).toBe(200);expect((await other.hit('state')).body.profiles).toHaveLength(0);});
 it('links a verified inbox, survives phone expiry, and refuses implicit account merges',async()=>{const c=client();await c.login('+15555550101');await c.save();await c.hit('verify',{link:true,contact:'owner@x.test',code:'123456'});const other=client();await other.login('other@x.test');expect((await other.hit('verify',{link:true,contact:'owner@x.test',code:'123456'})).status).toBe(409);time+=91*DAY;await other.login('owner@x.test');expect((await other.hit('state')).body.profiles).toHaveLength(1);});
 it('keeps each profile separate, requires reuse consent, and never includes private data in the partner exchange',async()=>{const c=client();await c.login('a@b.example');await c.save('Me');const id=await c.save('Family');const o=client();await o.login('other@b.example');const s=await scan(brands[1]);expect((await o.hit('use',{...s,profileId:id,consent:true})).status).toBe(404);expect((await c.hit('use',{...s,profileId:id})).status).toBe(400);const result=await c.hit('use',{...s,profileId:id,consent:true});expect(result.status).toBe(200);expect(await service(db,brands[1]).exchangeResult(brands[1].key,result.body)).toEqual({status:'research'});expect((await c.hit('read-fit',{profileId:id})).body).toEqual({status:'research'});});
 it('validates actual photo bytes, replaces only the photo, and permits removal',async()=>{const c=client();await c.login('a@b.example');const id=await c.save();expect((await c.hit('photo',{profileId:id,photo:'data:image/jpeg;base64,AAAA',consent:true})).status).toBe(400);const original=(await db.one<{fit:string}>('SELECT fit FROM profiles WHERE id=?',id))!.fit;await c.hit('photo',{profileId:id,photo,consent:true});expect((await c.hit('state')).body.profiles[0].hasPhoto).toBe(true);expect((await db.one<{fit:string}>('SELECT fit FROM profiles WHERE id=?',id))!.fit).toBe(original);await c.hit('photo',{profileId:id,photo:null});expect((await c.hit('state')).body.profiles[0].hasPhoto).toBe(false);});
 it('caps five per account even across two profiles and six parallel requests; duplicates do not submit twice',async()=>{const c=client();await c.login('one@x.test');const one=await c.save(),two=await c.save('Two');const ids=Array.from({length:6},()=>randomUUID());const make=(i:number)=>({requestId:ids[i],photo,garment:photo,profileId:i%2?one:two,consent:true});const replies=await Promise.all(ids.map((_,i)=>c.hit('render',make(i))));expect(replies.filter(r=>r.status===202)).toHaveLength(5);expect(replies.filter(r=>r.status===429)).toHaveLength(1);const ok=replies.findIndex(r=>r.status===202);expect((await c.hit('render',make(ok))).body).toEqual(replies[ok].body);expect(render.submit).toHaveBeenCalledTimes(5);expect((await c.hit('state')).body.remaining).toBe(0);time+=7*DAY;expect((await c.hit('state')).body.remaining).toBe(5);});
 it('meters anonymous partner renders separately and lets only the requesting browser see output',async()=>{const c=client(),other=client();await c.hit('state');await other.hit('state');const s=await scan();const args={...s,photo,consent:true,requestId:randomUUID(),payer:'account:bogus'};const {jobId}= (await c.hit('render',args)).body;expect(jobId).toBeTruthy();expect(render.submit.mock.calls[0]).toContain('https://a.example/shirt.jpg');expect((await other.hit('job',{...s,jobId})).status).toBe(404);expect((await c.hit('job',{...s,jobId})).body.state).toBe('completed');await c.hit('job',{...s,jobId});expect((await db.one<{n:number}>("SELECT COUNT(*)::int n FROM jobs WHERE payer='brand:a' AND state='completed'"))!.n).toBe(1);await c.login('a@x.test');expect((await c.hit('state')).body.remaining).toBe(5);});
 it('fails closed on consent, sponsor budget, and unknown starts; provider failure releases quota',async()=>{const c=client();await c.login('a@x.test');const r={photo,garment:photo,requestId:randomUUID()};expect((await c.hit('render',r)).status).toBe(400);render.submit.mockRejectedValueOnce(Error('timeout'));const ambiguous=await c.hit('render',{...r,consent:true});expect((await c.hit('job',ambiguous.body)).body.state).toBe('unknown');await c.hit('render',{...r,consent:true});expect(render.submit).toHaveBeenCalledTimes(1);const bad=await startJob(db,{...render,poll:async()=>({state:'failed'})},{payer:'brand:a',owner:'test',cap:1,globalCap:100,idem:randomUUID(),person:photo,garment:photo});expect(await used(db,'brand:a')).toBe(1);const {pollJob}=await import('./render');await pollJob(db,{...render,poll:async()=>({state:'failed'})},'test',bad.jobId);expect(await used(db,'brand:a')).toBe(0);await expect(startJob(db,render,{owner:'test',payer:'brand:a',cap:0,globalCap:100,idem:randomUUID(),person:photo,garment:photo})).rejects.toThrow(/budget/);});
 it('erases the household on deletion without resetting the weekly cap for the same login',async()=>{const c=client();await c.login('a@b.test');const id=await c.save();await c.hit('render',{photo,garment:photo,consent:true,requestId:randomUUID()});await c.hit('delete-account');expect((await c.hit('state')).body.signedIn).toBe(false);await c.login('a@b.test');expect((await c.hit('state')).body).toMatchObject({profiles:[],remaining:4});expect((await c.hit('photo',{profileId:id,photo:null})).status).toBe(404);});
 it('reopens saved data and partner sessions across a separate connection to the same durable database, and never writes private text in plaintext',async()=>{
  const c=client();await c.login('private@example.test');await c.save('Detectable Private Name');const s=await scan();
  // A second Store against the same URL/schema stands in for a different warm serverless instance reading what this one wrote.
  const reopened=await Store.connect(process.env.FITCHECK_TEST_DATABASE_URL!,key,()=>time,schema);
  try {
    const request=(path:string,body:unknown,cookieHeader:string)=>passport(new Request(`${origin}/api/fit/${path}`,{method:'POST',headers:{origin,'content-type':'application/json',cookie:cookieHeader},body:JSON.stringify(body)}),{db:reopened,origin,verify,render,globalCap:100,brands});
    const cookieHeader=[...c.jar].map(([k,v])=>k+'='+v).join('; ');
    expect((await (await request('state',{},cookieHeader)).json()).profiles[0].name).toBe('Detectable Private Name');
    expect((await request('context',s,'')).status).toBe(200);
    const rows=await db.all<Record<string,string|null>>('SELECT name,fit,photo FROM profiles UNION ALL SELECT recovery,meter,NULL FROM accounts UNION ALL SELECT payload,code,NULL FROM scans');
    const blob=JSON.stringify(rows);
    for(const text of ['Detectable Private Name','private@example.test',s.scanToken,'94.2'])expect(blob.includes(text)).toBe(false);
  } finally { await reopened.close(); }
 });
 it('removing a phone leaves the household with its verified inbox and an empty account for a new phone holder',async()=>{const c=client();await c.login('+15555550123');await c.save('First household');expect((await c.hit('remove-phone')).status).toBe(409);await c.hit('verify',{link:true,contact:'first@x.test',code:'123456'});expect((await c.hit('remove-phone')).status).toBe(200);const other=client();await other.login('+15555550123');expect((await other.hit('state')).body.profiles).toEqual([]);await other.login('first@x.test');expect((await other.hit('state')).body.profiles[0].name).toBe('First household');});
 it('requires separate photo consent and purges old photos and expired guest sessions without deleting the saved fit',async()=>{const c=client();await c.login('owner@x.test');expect((await c.hit('save',{name:'Me',consent:true,fit,photo})).status).toBe(400);await c.hit('save',{name:'Me',consent:true,fit,photo,photoConsent:true});const s=await scan();time+=366*DAY;await c.login('owner@x.test');expect((await c.hit('state')).body.profiles[0]).toMatchObject({hasFit:true,hasPhoto:false});expect((await c.hit('context',s)).status).toBe(410);});
 it('uses documented provider protocols and never sends an image on an unconfigured renderer',async()=>{vi.stubEnv('FITCHECK_RENDER_ENABLED','false');expect(()=>renderer()).toThrow();vi.stubEnv('FITCHECK_AUTH_URL','https://auth.example');vi.stubEnv('FITCHECK_AUTH_PUBLIC_KEY','fixture');const fetcher=vi.fn(async()=>Response.json({access_token:'test',user:{phone:'15555550101'}}));vi.stubGlobal('fetch',fetcher);await otp({field:'phone',value:'+15555550101'},'123456');expect(fetcher).toHaveBeenCalledWith(new URL('https://auth.example/auth/v1/verify'),expect.objectContaining({body:JSON.stringify({phone:'+15555550101',type:'sms',token:'123456'})}));await expect(otp({field:'email',value:'a@b.test'},'123456')).rejects.toThrow('Verification failed');});
 it('genuine PG concurrency: eight browsers racing to claim the same never-before-seen phone create exactly one account, and the losers are rejected (not duplicated)',async()=>{
  const attempts=await Promise.all(Array.from({length:8},()=>client().login('+15555559999')));
  // Exactly one bare "new device" attempt may win the race and create the account; every other
  // concurrent claim on that identity -- having no recovery proof and no prior session -- must be
  // rejected outright rather than silently minting a second account for the same phone number.
  expect(attempts.filter(r=>r.status===200)).toHaveLength(1);
  expect(attempts.filter(r=>r.status===403)).toHaveLength(7);
  expect((await db.one<{n:number}>('SELECT COUNT(*)::int n FROM accounts'))!.n).toBe(1);
  expect((await db.one<{n:number}>('SELECT COUNT(*)::int n FROM identities'))!.n).toBe(1);
  expect((await db.one<{n:number}>('SELECT COUNT(*)::int n FROM logins'))!.n).toBe(1);
 });
 it('reserves a retry once and enforces a shared daily ceiling across separate connections and payers',async()=>{
  const other=await Store.connect(process.env.FITCHECK_TEST_DATABASE_URL!,key,()=>time,schema);
  try {
    const make=(owner:string, idem:string)=>({owner,payer:'brand:'+owner,cap:8,globalCap:2,idem,person:photo,garment:photo});
    const first=make('first',randomUUID());
    const repeated=await Promise.all([startJob(db,render,first),startJob(other,render,first)]);
    expect(repeated[0]).toEqual(repeated[1]); expect(render.submit).toHaveBeenCalledTimes(1);
    const race=await Promise.allSettled([startJob(db,render,make('second',randomUUID())),startJob(other,render,make('third',randomUUID()))]);
    expect(race.filter(r=>r.status==='fulfilled')).toHaveLength(1); expect(render.submit).toHaveBeenCalledTimes(2);
  }finally{await other.close();}
 });
 it('Google profiles survive the phone-only inactivity purge and rotate into a fresh session',async()=>{
  const {accountForSubject,rotateLogin,account}=await import('./auth');
  const id=await db.tx(()=>accountForSubject(db,db.privateIndex('identity','google:project:shopper'),'google'));
  time+=91*DAY; await db.prune();
  const token=await db.tx(()=>rotateLogin(db,id,'')); expect((await account(db,token))?.id).toBe(id);
 });
 it('genuine PG concurrency: two parallel exchanges of the same one-time partner result settle exactly one (as partnerResponse always wraps each call in a transaction, so this locks the one scan row for the loser)',async()=>{
  const s=await scan();const a=service(db,brands[0]);const r=await a.completeMeasurement(s.sessionId,s.scanToken,fit);
  const other=await Store.connect(process.env.FITCHECK_TEST_DATABASE_URL!,key,()=>time,schema);
  try {
   const outcomes=await Promise.allSettled([db.tx(()=>a.exchangeResult(brands[0].key,r)),other.tx(()=>service(other,brands[0]).exchangeResult(brands[0].key,r))]);
   expect(outcomes.filter(o=>o.status==='fulfilled')).toHaveLength(1);
   expect(outcomes.filter(o=>o.status==='rejected')).toHaveLength(1);
  } finally { await other.close(); }
 });
});
