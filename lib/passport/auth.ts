import { randomUUID, timingSafeEqual } from 'node:crypto';
import { DAY, digest, fail, secret, type Store } from './store';
export function contact(raw:unknown) {
  if(typeof raw!=='string' || raw.length>254) fail(400,'Enter an email or a phone number with country code.');
  const value=raw.trim();
  if (/^\+[1-9]\d{7,14}$/.test(value)) return { field:'phone' as const,value };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return { field:'email' as const,value:value.toLowerCase() };
  fail(400,'Enter an email or a phone number with country code.');
}
export type Identity = ReturnType<typeof contact>;
export async function otp(who:Identity, code?:string) {
  const url=process.env.FITCHECK_AUTH_URL, key=process.env.FITCHECK_AUTH_PUBLIC_KEY;
  if(!url?.startsWith('https://') || !key) fail(503,'Email and SMS delivery are not configured.');
  const res=await fetch(new URL(code?'/auth/v1/verify':'/auth/v1/otp',url),{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{apikey:key,'content-type':'application/json'},body:JSON.stringify({[who.field]:who.value,...(code?{type:who.field==='email'?'email':'sms',token:code}:{create_user:true})})});
  if(!res.ok) fail(res.status===429?429:code?401:503, code?'The code was not accepted. Request a new one.':'A code could not be sent. Try again later.');
  if(!code) return;
  const data=await res.json(); const value=data.user?.[who.field];
  if(!data.access_token || typeof value!=='string' || (who.field==='phone'?value.replace(/^\+?/,'+'):value.toLowerCase())!==who.value) fail(401,'Verification failed.');
}
export async function account(db:Store,token:string) {
  return db.one<{id:string;email:number;meter:string}>(`SELECT a.id,a.email,a.meter FROM logins l JOIN accounts a ON l.account=a.id WHERE token=? AND expires>? AND (email=1 OR last_login>? OR EXISTS (SELECT 1 FROM identities i WHERE i.account=a.id AND i.kind='google'))`,digest(token),db.now(),db.now()-90*DAY);
}
// Call only after a successful verification of this specific address. SMS alone never unlocks an old body.
export async function signedIn(db:Store, who:Identity, current:string, proof:unknown, link:boolean) {
  return db.tx(async()=>{
    await db.prune(); const active=await account(db,current), subject=db.privateIndex('identity',who.field+':'+who.value);
    await db.lock(subject); // Serializes only this identity's account creation/link race, never the whole table.
    const existing=await db.one<{id:string;recovery:string}>('SELECT a.id,a.recovery FROM identities i JOIN accounts a ON a.id=i.account WHERE subject=?',subject);
    let id:string, recovery:string|undefined;
    if(link) {
      if(!active || who.field!=='email') fail(403,'Sign in before adding a verified email.');
      if(existing && existing.id!==active.id) fail(409,'That sign-in is already in use. Accounts cannot be merged.'); id=active.id;
    } else if(existing) {
      if(who.field==='phone' && active?.id!==existing.id && !(typeof proof==='string' && timingSafeEqual(Buffer.from(digest(proof)),Buffer.from(existing.recovery)))) fail(403,'On a new device, also enter your Fitcheck recovery key or sign in with your linked email.');
      id=existing.id;
    } else { id=randomUUID(); recovery=who.field==='phone'?secret():undefined; await db.run('INSERT INTO accounts VALUES(?,?,?,?,?)',id,digest(recovery??secret()),db.now(),Number(who.field==='email'),db.privateIndex('allowance',subject)); }
    await db.run('INSERT INTO identities VALUES(?,?,?) ON CONFLICT(subject) DO NOTHING',subject,who.field,id);
    await db.run('UPDATE accounts SET last_login=?,email=GREATEST(email,?) WHERE id=?',db.now(),Number(who.field==='email'),id);
    const token=await rotateLogin(db,id,current);
    return {token,recovery};
  });
}

/**
 * Deletes the presented cookie token (if any) and mints a fresh 30-day one for `id`. Shared by every
 * sign-in path -- OTP (above) and Google (google-session.ts) -- so both rotate the same login table
 * the same way instead of each inventing its own session-token logic.
 */
export async function rotateLogin(db:Store, id:string, current:string): Promise<string> {
  await db.run('DELETE FROM logins WHERE token=?',digest(current));
  const token=secret();
  await db.run('INSERT INTO logins VALUES(?,?,?)',digest(token),id,db.now()+30*DAY);
  return token;
}

/**
 * Finds the account already linked to this exact identity subject, or creates a fresh one. Never
 * merges with any other identity's account (not even by a matching email) -- the caller's `subject`
 * alone decides, so distinct identity namespaces (OTP contact vs. a Google subject) never collide.
 */
export async function accountForSubject(db:Store, subject:string, kind:string): Promise<string> {
  await db.lock(subject);
  const existing=await db.one<{id:string}>('SELECT account AS id FROM identities WHERE subject=?',subject);
  if (existing) return existing.id;
  const id=randomUUID();
  await db.run('INSERT INTO accounts VALUES(?,?,?,?,?)',id,digest(secret()),db.now(),0,db.privateIndex('allowance',subject));
  await db.run('INSERT INTO identities VALUES(?,?,?) ON CONFLICT(subject) DO NOTHING',subject,kind,id);
  return id;
}
