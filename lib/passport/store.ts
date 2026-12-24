import { AsyncLocalStorage } from 'node:async_hooks';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import postgres, { type Sql, type TransactionSql } from 'postgres';
import { PartnerError } from '../partner-service';

export const DAY = 86_400_000;
export const secret = () => randomBytes(32).toString('base64url');
export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export function fail(status: number, message: string): never { throw new PartnerError(message, status); }

const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
function toPg(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

/** A server-only CRUD connection. Apply the private-schema migration separately as its owner. */
export class Store {
  private readonly als = new AsyncLocalStorage<TransactionSql>();
  private constructor(private readonly sql: Sql, private readonly schema: string, private readonly key: Buffer, readonly now: () => number) {}
  static async connect(url: string, key: Buffer, now = Date.now, schema = 'fitcheck'): Promise<Store> {
    const parsed = new URL(url);
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || key.length !== 32) throw Error('Invalid database configuration.');
    const local = loopback(parsed.hostname);
    const fixture = local && process.env.FITCHECK_PG_LOCAL_TEST === 'true' && !process.env.VERCEL;
    if ((local && !fixture) || (schema !== 'fitcheck' && !(fixture && ['test_passport','test_billing'].includes(schema)))) throw Error('Invalid database environment.');
    if (parsed.search || parsed.hash) throw Error('Use the pooler connection string without driver options.');
    // postgres.js 3.4.8 supports max_pipeline at runtime but omits it from Options.
    const options = { max: 1, max_pipeline: 1, prepare: false, idle_timeout: 20, connect_timeout: 10,
      ssl: local ? false : { rejectUnauthorized: true, ...(process.env.FITCHECK_PG_CA ? {ca:process.env.FITCHECK_PG_CA} : {}) }, onnotice: () => {} };
    const sql = postgres(url, options);
    return new Store(sql, schema, key, now);
  }
  async close() { await this.sql.end({ timeout: 5 }); }
  /** Never rely on connection startup parameters or session-level state through a transaction pooler. */
  async tx<T>(fn: () => Promise<T> | T): Promise<T> {
    if (this.als.getStore()) return fn();
    return await this.sql.begin(async client => {
      await client.unsafe(`SET LOCAL search_path TO pg_catalog, ${this.schema}`);
      return this.als.run(client,fn);
    }) as T;
  }
  private async query(statement: string, args: unknown[]) {
    return this.tx(() => this.als.getStore()!.unsafe(toPg(statement), args as never[], {prepare:false}));
  }
  async one<T>(sql: string, ...args: unknown[]): Promise<T | undefined> { return (await this.query(sql,args))[0] as T | undefined; }
  async all<T>(sql: string, ...args: unknown[]): Promise<T[]> { return await this.query(sql,args) as unknown as T[]; }
  async run(sql: string, ...args: unknown[]) { return {changes:(await this.query(sql,args)).count ?? 0}; }
  async lock(key: string) {
    const tx = this.als.getStore();
    if (!tx) throw Error('Database lock requires a transaction.');
    await tx.unsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);
  }
  privateIndex(scope: string, value: string) { return createHmac('sha256',this.key).update(scope+'\0'+value).digest('hex'); }
  seal(scope: string, value: unknown) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(scope));
    const bytes = Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64');
  }
  open<T>(scope: string, payload: string): T {
    const data = Buffer.from(payload,'base64'), cipher = createDecipheriv('aes-256-gcm',this.key,data.subarray(0,12));
    cipher.setAAD(Buffer.from(scope)); cipher.setAuthTag(data.subarray(12,28));
    return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString('utf8')) as T;
  }
  async limit(bucket: string, count: number, window: number) {
    const now=this.now();
    const result=await this.run(`INSERT INTO limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN limits.until_ms<=? THEN 1 ELSE limits.hits+1 END, until_ms=CASE WHEN limits.until_ms<=? THEN excluded.until_ms ELSE limits.until_ms END WHERE limits.until_ms<=? OR limits.hits<?`,bucket,now+window,now,now,now,count);
    if (!result.changes) fail(429,'Too many attempts. Try again later.');
  }
  async prune() {
    const now = this.now();
    await this.tx(async () => {
      await this.run("DELETE FROM accounts WHERE email=0 AND last_login<=? AND NOT EXISTS (SELECT 1 FROM identities i WHERE i.account=accounts.id AND i.kind='google')",now-90*DAY);
      await this.run('DELETE FROM logins WHERE expires<=?',now);
      await this.run('DELETE FROM scans WHERE expires<=?',now);
      await this.run('DELETE FROM limits WHERE until_ms<=?',now);
      await this.run('UPDATE profiles SET photo=NULL,photo_at=NULL WHERE photo_at<=?',now-365*DAY);
      await this.run("DELETE FROM jobs WHERE (payer LIKE 'account:%' AND created<=?) OR created<=?",now-8*DAY,now-365*DAY);
    });
  }
}

let cached: Promise<Store> | undefined;
export function store(): Promise<Store> {
  const url=process.env.FITCHECK_DATABASE_URL,key=process.env.FITCHECK_DATA_KEY;
  if (!url || !key || !/^[a-f0-9]{64}$/i.test(key)) fail(503,'Private storage needs a database URL and a data key.');
  return cached ??= Store.connect(url,Buffer.from(key,'hex')).catch(e=>{cached=undefined;throw e;});
}
