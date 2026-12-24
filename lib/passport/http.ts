import { PartnerError } from '../partner-service';
import { forScan, type Brand } from '../partner-runtime';
import { account, contact, otp, signedIn } from './auth';
import { addProfile, cleanImage, measurements, profilePhoto, profiles, row, saveFit } from './profiles';
import { pollJob, reconcile, renderer, startJob, used, type Renderer } from './render';
import { DAY, digest, fail, secret, store, type Store } from './store';
import { configuredMeter, pushMeter } from './billing';
import { readInput } from './input';

type Dependencies={db?:Store;verify?:typeof otp;render?:Renderer;brands?:Brand[];origin?:string;globalCap?:number};
export async function passport(request:Request,deps:Dependencies={}):Promise<Response> {
  const headers=new Headers({'cache-control':'private, no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'});
  const json=(v:unknown,status=200)=>Response.json(v,{status,headers});
  try {
    const url=new URL(request.url),action=url.pathname.split('/').pop();
    const origin=deps.origin??process.env.FITCHECK_ORIGIN;
    if(!origin || !(origin.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) fail(503,'Fitcheck’s private account service is not configured.');
    if(request.method!=='POST') fail(405,'Use POST.');
    const db=deps.db??await store();
    if(action==='maintenance') {
      if(!process.env.FITCHECK_MAINTENANCE_KEY || request.headers.get('authorization')!=='Bearer '+process.env.FITCHECK_MAINTENANCE_KEY) fail(403,'Not authorized.');
      await db.prune(); const result=process.env.FITCHECK_RENDER_ENABLED==='true'?await reconcile(db,renderer()):{checked:0};
      const unknownSubmissions=(await db.one<{n:number}>("SELECT COUNT(*)::int n FROM jobs WHERE state='unknown' OR (state='reserved' AND created<?) OR (state='pending' AND created<?)",db.now()-60000,db.now()-3600000))!.n;
      return json({...result,...await pushMeter(db),unknownSubmissions});
    }
    if(request.headers.get('origin')!==origin || request.headers.get('sec-fetch-site')==='cross-site') fail(403,'Open Fitcheck to continue.');
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json') fail(415,'Use JSON.');
    const secure=origin.startsWith('https:'), prefix=secure?'__Host-fc_':'fc_dev_';
    function cookie(name:string){return (request.headers.get('cookie')??'').split(';').map(s=>s.trim()).find(s=>s.startsWith(prefix+name+'='))?.split('=')[1]??'';}
    function set(name:string,value:string,age:number){headers.append('set-cookie',`${prefix}${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure?'; Secure':''}`);}
    const raw=await readInput(request,action==='render'?3_100_000:action==='photo'||action==='save'?1_650_000:16_384);
    await db.prune(); const token=cookie('login'), a=await account(db,token);
    const owner=()=>a?.id??fail(401,'Sign in to use a saved profile.');
    const guest=cookie('guest');
    async function scan(){if(typeof raw.sessionId!=='string'||typeof raw.scanToken!=='string') fail(401,'Open the scan from the store.');
      const {brand,api}=await forScan(db,raw.sessionId,deps.brands); const details=await api.context(raw.sessionId,raw.scanToken); return {brand,api,details,id:raw.sessionId,token:raw.scanToken};}
    const listing=async()=>({signedIn:!!a,hasEmail:!!a?.email,hasPhone:!!a&&!!(await db.one("SELECT subject FROM identities WHERE account=? AND kind='phone'",a.id)),profiles:a?await profiles(db,a.id):[],remaining:a?Math.max(0,5-await used(db,'account:'+a.meter)):0});
    if(action==='state'){if(!guest) set('guest',secret(),86400);return json(await listing());}
    if(action==='context'){const s=await scan();return json({merchant:s.brand.name??s.details.merchant,product:s.details.product,sponsored:!!s.details.garment&&s.brand.weeklyBudget>0});}
    if(action==='send'||action==='verify'){
      if(process.env.FITCHECK_LOGIN_MODE==='google') fail(403,'Sign in with Google.');
      const who=contact(raw.contact);const bucket=db.privateIndex('attempts',who.field+who.value);
      if(action==='send'){await db.tx(async()=>{await db.limit('send:'+bucket,1,60_000);await db.limit('daily:'+bucket,8,DAY);await db.limit('all-otp',Number(process.env.FITCHECK_DAILY_OTP_LIMIT)||100,DAY);}); await (deps.verify??otp)(who);return json({sent:true});}
      if(typeof raw.code!=='string'||!/^\d{6}$/.test(raw.code)) fail(400,'Enter the six-digit code.');
      await db.limit('verify:'+bucket,10,600_000);await (deps.verify??otp)(who,raw.code);
      const session=await signedIn(db,who,token,raw.recovery,raw.link===true);set('login',session.token,30*86400);return json({signedIn:true,recovery:session.recovery});
    }
    if(action==='remove-phone'){const id=owner();if(!a?.email)fail(409,'Link a verified email first.');await db.tx(async()=>{const e=await db.one<{subject:string}>("SELECT subject FROM identities WHERE account=? AND kind='email' ORDER BY subject LIMIT 1",id);if(!e)fail(409,'Link a verified email first.');const meter=db.privateIndex('allowance',e.subject);await db.run('UPDATE jobs SET payer=? WHERE owner=? AND payer=?','account:'+meter,'account:'+id,'account:'+a.meter);await db.run('UPDATE accounts SET meter=? WHERE id=?',meter,id);await db.run("DELETE FROM identities WHERE account=? AND kind='phone'",id);await db.run('DELETE FROM logins WHERE account=? AND token<>?',id,digest(token));});return json({ok:true});}
    if(action==='logout'){await db.run('DELETE FROM logins WHERE token=?',digest(token));set('login','',0);set('guest','',0);return json({ok:true});}
    if(action==='read-fit'){const r=await row(db,owner(),raw.profileId);return json(process.env.FITCHECK_SIZES_ENABLED==='true'?{status:'ready',fit:measurements(db,r)}:{status:'research'});}
    if(action==='profile'){if(raw.consent!==true) fail(400,'Confirm you may manage this profile.');const id=await db.tx(()=>addProfile(db,owner(),raw.name));return json({id},201);}
    if(action==='save'){if(raw.consent!==true) fail(400,'Choose to save these measurements first.');const id=owner();if(raw.photo!==undefined && raw.photoConsent!==true) fail(400,'Choose separately to save a try-on photo.');const pic=raw.photo!==undefined?await cleanImage(raw.photo,true):null;
      if(!await account(db,token)) fail(401,'Sign in again.');return json(await db.tx(async()=>{const profile=raw.profileId??(await addProfile(db,id,raw.name));await saveFit(db,id,profile,raw.fit);if(pic){const r=await row(db,id,profile);await db.run('UPDATE profiles SET photo=?,photo_at=? WHERE id=?',db.seal('photo:'+r.id,pic),db.now(),r.id);}return {saved:true,profileId:profile};}));}
    if(action==='photo'){const id=owner();const r=await row(db,id,raw.profileId);if(raw.photo!==null&&raw.consent!==true) fail(400,'Confirm photo storage.'); const pic=raw.photo===null?null:await cleanImage(raw.photo,true);await db.run('UPDATE profiles SET photo=?,photo_at=? WHERE id=? AND account=?',pic?db.seal('photo:'+r.id,pic):null,pic?db.now():null,r.id,id);return json({ok:true});}
    if(action==='delete-profile'){const id=owner();const r=await row(db,id,raw.profileId);await db.run('DELETE FROM profiles WHERE id=? AND account=?',r.id,id);return json({ok:true});}
    if(action==='delete-account'){const id=owner();await db.tx(async()=>{await db.run('DELETE FROM accounts WHERE id=?',id);await db.run("UPDATE jobs SET prediction=NULL,owner='erased:'||id WHERE owner=?",'account:'+id);});set('login','',0);return json({ok:true});}
    if(action==='use'){if(raw.consent!==true) fail(400,'Confirm use for this store.');return json(await db.tx(async()=>{const s=await scan();return await s.api.completeMeasurement(s.id,s.token,measurements(db,await row(db,owner(),raw.profileId)));}));}
    if(action==='render'||action==='job'){
      const s=raw.sessionId===undefined?undefined:await scan();
      if(s && !/^[\w-]{43}$/.test(guest)) fail(401,'Reopen Fitcheck to start a private preview.');
      const viewer=s?'guest:'+digest(guest+':'+s.id):'account:'+owner();
      const p=deps.render??renderer(); if(action==='job')return json(await pollJob(db,p,viewer,raw.jobId));
      if(raw.consent!==true) fail(400,'Allow the preview provider to process these photos.');
      if(s && (!s.details.garment || !s.brand.weeklyBudget)) fail(409,'This store has not enabled sponsored try-ons.');
      const person=typeof raw.photo==='string'?await cleanImage(raw.photo,true):profilePhoto(db,await row(db,owner(),raw.profileId));
      const garment=s?s.details.garment!:await cleanImage(raw.garment,false);
      return json(await startJob(db,p,{owner:viewer,meter:s?configuredMeter(s.brand.stripeCustomer):undefined,payer:s?'brand:'+s.brand.id:'account:'+a!.meter,cap:s?s.brand.weeklyBudget:5,globalCap:deps.globalCap??Number(process.env.FITCHECK_RENDER_DAILY_MAX),idem:raw.requestId,person,garment}),202);
    }
    fail(404,'Not found.');
  }catch(e){return json({error:e instanceof PartnerError?e.message:'Fitcheck is temporarily unavailable. Please try again.'},e instanceof PartnerError?e.status:503);}
}
