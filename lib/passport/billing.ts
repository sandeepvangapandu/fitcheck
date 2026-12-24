import { DAY, fail, type Store } from './store';
export type Meter={customer:string;event:string};
export function configuredMeter(customer:string|undefined):Meter|undefined {
  if(process.env.FITCHECK_BILLING_ENABLED!=='true')return;
  const event=process.env.FITCHECK_STRIPE_METER;
  if(!customer||!/^cus_[A-Za-z0-9]+$/.test(customer)||!event||!/^[-\w]{1,80}$/.test(event)||!process.env.FITCHECK_STRIPE_KEY)fail(503,'Sponsored billing has not been configured for this store.');
  return {customer,event};
}
type Event=Meter & {job:string;created:number};
export async function pushMeter(db:Store, send=(async(e:Event)=>{
  const r=await fetch('https://api.stripe.com/v1/billing/meter_events',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{authorization:'Bearer '+process.env.FITCHECK_STRIPE_KEY,'Idempotency-Key':'fitcheck-'+e.job,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({event_name:e.event,identifier:'fitcheck-'+e.job,timestamp:String(Math.floor(e.created/1000)),'payload[stripe_customer_id]':e.customer,'payload[value]':'1'})});
  return r.ok;
})) {
  if(process.env.FITCHECK_BILLING_ENABLED!=='true')return {accepted:0,needsReview:0};
  // Keep ambiguous submissions inside the provider's idempotency window. Older exceptions require invoice reconciliation.
  const due=await db.all<Event>(`SELECT b.job,b.customer,b.event,j.created FROM billing b JOIN jobs j ON j.id=b.job WHERE j.state='completed' AND b.accepted IS NULL AND b.retry_after<=? AND (b.first_attempt IS NULL OR b.first_attempt>?) AND j.created>? ORDER BY j.created LIMIT 12`,db.now(),db.now()-23*3600000,db.now()-34*DAY);
  let accepted=0;
  for(const e of due){const claim=await db.run('UPDATE billing SET first_attempt=COALESCE(first_attempt,?),retry_after=? WHERE job=? AND accepted IS NULL AND retry_after<=?',db.now(),db.now()+300000,e.job,db.now());if(!claim.changes)continue;
    try{if(await send(e)){await db.run('UPDATE billing SET accepted=? WHERE job=?',db.now(),e.job);accepted++;}}catch{/* Keep the same event ID for the next bounded retry. */}}
  const count=await db.one<{n:number}>(`SELECT COUNT(*)::int n FROM billing b JOIN jobs j ON j.id=b.job WHERE j.state='completed' AND b.accepted IS NULL AND (b.first_attempt<=? OR j.created<=?)`,db.now()-23*3600000,db.now()-34*DAY);
  return {accepted,needsReview:count!.n};
}
