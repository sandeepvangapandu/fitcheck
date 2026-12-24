import { handlePartner } from './partner-http';
import { createPartnerApi, PartnerError, type Session } from './partner-service';
import type { SizeChart } from './partner-fit';
import { digest, fail, store, type Store } from './passport/store';

export type Brand = { id: string; key: string; origins: string[]; weeklyBudget: number; stripeCustomer?: string; name?: string };
export function brands(): Brand[] {
  const raw=process.env.FITCHECK_BRANDS;
  const list: Brand[] = raw ? JSON.parse(raw) : [{id:'default',key:process.env.FITCHECK_PARTNER_KEY,origins:(process.env.FITCHECK_RETURN_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean),weeklyBudget:0}];
  // HTTPS only. The one exception is the Fitcheck origin itself during loopback development (the demo store).
  const devOrigin=/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(process.env.FITCHECK_ORIGIN??'')&&!process.env.VERCEL?process.env.FITCHECK_ORIGIN:undefined;
  if (!Array.isArray(list) || !list.length || list.some(b=> !b || !/^[a-zA-Z0-9_-]{1,64}$/.test(b.id) || !/^[\w-]{16,256}$/.test(b.key??'') || !Array.isArray(b.origins) || !b.origins.length || b.origins.some(o=>new URL(o).origin!==o || !(o.startsWith('https://')||o===devOrigin)) || !Number.isSafeInteger(b.weeklyBudget) || b.weeklyBudget<0 || (b.name!==undefined && (typeof b.name!=='string' || !b.name.trim() || b.name.length>60 || /[\u0000-\u001f\u007f<>]/.test(b.name)))) || new Set(list.map(b=>b.id)).size!==list.length || new Set(list.map(b=>b.key)).size!==list.length) fail(503,'Partner API is not configured.');
  return list;
}
export function service(db: Store, b: Brand) {
  // `code`/`id` come only from this module's own fixed column whitelist below, never from request input.
  async function get(column:'id'|'code',key:string) {
    // FOR UPDATE: every call here runs inside partnerResponse's per-request transaction, so this locks
    // only the one matched scan row for the rest of that request -- not the whole scans table -- which is
    // what makes a one-time result exchange or a measurement write race-free against a concurrent request
    // for the *same* scan, while unrelated scans/brands proceed in parallel.
    const row=await db.one<{id:string;payload:string}>(`SELECT id,payload FROM scans WHERE brand=? AND ${column}=? AND expires>? FOR UPDATE`,b.id,key,db.now());
    return row ? db.open<Session>('scan:'+row.id,row.payload) : undefined;
  }
  return createPartnerApi({partnerKey:b.key,allowedReturnOrigins:b.origins,now:db.now,sizesEnabled:process.env.FITCHECK_SIZES_ENABLED==='true',storage:{
    chart: async p=>{ const r=await db.one<{payload:string}>('SELECT payload FROM charts WHERE brand=? AND product=?',b.id,p); return r?JSON.parse(r.payload) as SizeChart:null; },
    putChart: async (p,c)=>{ await db.run('INSERT INTO charts VALUES(?,?,?) ON CONFLICT(brand,product) DO UPDATE SET payload=excluded.payload',b.id,p,JSON.stringify(c)); },
    session:id=>get('id',id), byCode:key=>get('code',digest(key)),
    save: async s=>{await db.run('INSERT INTO scans VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET brand=excluded.brand,code=excluded.code,expires=excluded.expires,payload=excluded.payload',s.id,b.id,s.resultCode?digest(s.resultCode):null,s.createdAt+30*60_000,db.seal('scan:'+s.id,s));}
  }});
}
export async function forScan(db:Store,id:string,configured:Brand[]=brands()) {
  const row=await db.one<{brand:string}>('SELECT brand FROM scans WHERE id=? AND expires>?',id,db.now());
  const b=configured.find(b=>b.id===row?.brand); if (!b) fail(410,'This scan is no longer available.');
  return {brand:b,api:service(db,b)};
}
export async function partnerResponse(request:Request):Promise<Response> {
  try {
    const db=await store(); await db.prune(); const configured=brands();
    const path=new URL(request.url).pathname;
    const scan=path.match(/^\/v1\/sessions\/([^/]+)\//);
    const key=(request.headers.get('authorization')??'').replace(/^Bearer /,'');
    const b=scan ? (await forScan(db,scan[1],configured)).brand : configured.find(b=>b.key===key);
    if (!b) fail(401,'Not authorized.');
    if(path==='/v1/usage') {
      if(request.method!=='GET') fail(405,'Method not allowed.');
      const rows=await db.all(`SELECT to_char(to_timestamp(created/1000) AT TIME ZONE 'UTC','YYYY-MM') AS month, COUNT(*)::int AS "completedTryOns" FROM jobs WHERE payer=? AND state='completed' GROUP BY month ORDER BY month`, 'brand:'+b.id);
      return Response.json(rows,{headers:{'cache-control':'no-store'}});
    }
    const api=service(db,b);
    // Body parsing is asynchronous; lock only the synchronous read/modify/write operation.
    const atomic=new Proxy(api,{get(target,property:keyof typeof api){ const fn=target[property]; return (...args:unknown[])=>db.tx(()=>Reflect.apply(fn,target,args)); }});
    return await handlePartner(request,atomic);
  } catch (e) { return Response.json({error:e instanceof PartnerError?e.message:'Partner API is unavailable.'},{status:e instanceof PartnerError?e.status:503,headers:{'cache-control':'no-store'}}); }
}
