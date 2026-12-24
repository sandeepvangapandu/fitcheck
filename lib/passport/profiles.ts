import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { parseFit } from '../partner-service';
import type { FitRecord } from '../partner-fit';
import { fail, type Store } from './store';
export async function cleanImage(raw:unknown, portrait:boolean) {
  if(typeof raw!=='string'||raw.length>1_500_000||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(raw)) fail(400,'Choose a smaller JPEG, PNG, or WebP photo.');
  const src=Buffer.from(raw.slice(raw.indexOf(',')+1),'base64');
  try { const image=sharp(src,{limitInputPixels:16_000_000,failOn:'warning'}); const meta=await image.metadata();
    if(!['jpeg','png','webp'].includes(meta.format??'') || (meta.pages??1)>1) throw Error();
    const {data,info}=await image.rotate().resize({width:864,height:1296,fit:'inside',withoutEnlargement:true}).jpeg({quality:82}).toBuffer({resolveWithObject:true});
    if(info.width<100 || info.height<100 || (portrait&&(info.width<480||info.height<720||info.width>=info.height))) throw Error();
    return 'data:image/jpeg;base64,'+data.toString('base64');
  } catch { fail(400,portrait?'Use a clear upright photo, at least 480 × 720 pixels.':'Use a clear garment photograph.'); }
}
type Row={id:string;name:string;fit:string|null;photo:string|null;updated:number};
export async function row(db:Store,account:string,id:unknown) {
  if(typeof id!=='string') fail(400,'Choose a profile.');
  const r=await db.one<Row>('SELECT * FROM profiles WHERE account=? AND id=?',account,id); if(!r) fail(404,'Profile not found.'); return r;
}
export async function profiles(db:Store,owner:string) {
  // Postgres folds an unquoted alias to lowercase (unlike SQLite), so these must be quoted to come back camelCase.
  const rows=await db.all<Omit<Row,'photo'|'fit'>&{hasFit:boolean;hasPhoto:boolean}>('SELECT id,name,fit IS NOT NULL AS "hasFit",photo IS NOT NULL AS "hasPhoto",updated FROM profiles WHERE account=? ORDER BY updated DESC,id',owner);
  return rows.map(r=>({...r,name:db.open<string>('name:'+r.id,r.name),hasFit:!!r.hasFit,hasPhoto:!!r.hasPhoto}));
}
export async function addProfile(db:Store,owner:string,name:unknown) {
  if(typeof name!=='string'|| !name.trim()||name.trim().length>40) fail(400,'Use a profile name of 1 to 40 characters.');
  await db.lock('profiles:'+owner);
  if((await profiles(db,owner)).length>=12) fail(409,'This account already has 12 profiles.');
  const id=randomUUID(); await db.run('INSERT INTO profiles(id,account,name,updated) VALUES(?,?,?,?)',id,owner,db.seal('name:'+id,name.trim()),db.now());return id;
}
export async function saveFit(db:Store,owner:string,id:unknown,raw:unknown) {
  const r=await row(db,owner,id); const fit=parseFit(raw); await db.run('UPDATE profiles SET fit=?,updated=? WHERE id=? AND account=?',db.seal('fit:'+r.id,{heightCm:fit.heightCm,body:fit.body,source:'turn-outline-v1'}),db.now(),r.id,owner);
}
export function measurements(db:Store,r:Row) {
  if(!r.fit) fail(409,'Measure this profile first.'); const f=db.open<Pick<FitRecord,'heightCm'|'body'>>('fit:'+r.id,r.fit);
  return {heightCm:f.heightCm,chestCm:f.body.chest,waistCm:f.body.waist,hipsCm:f.body.hips};
}
export function profilePhoto(db:Store,r:Row) { if(!r.photo) fail(409,'Choose a try-on photo first.'); return db.open<string>('photo:'+r.id,r.photo); }
