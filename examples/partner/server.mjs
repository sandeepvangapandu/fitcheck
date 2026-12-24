// Minimal merchant-side integration. Keep the key here, never in storefront JS.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
const service = new URL(process.env.FITCHECK_ORIGIN);
const merchant = new URL(process.env.MERCHANT_ORIGIN);
const sku = process.env.MERCHANT_PRODUCT_ID || 'shirt-001';
if (!process.env.MERCHANT_PARTNER_KEY || !/^https:$/.test(merchant.protocol)) throw Error('Set the server key and a merchant HTTPS origin (local reverse proxy for development).');
const safe = (v) => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function call(path, data) {
  const r = await fetch(new URL(path, service), {method:'POST', redirect:'error', signal:AbortSignal.timeout(8000), headers:{authorization:'Bearer '+process.env.MERCHANT_PARTNER_KEY,'content-type':'application/json'},body:JSON.stringify(data)});
  if (!r.ok) throw Error('Fitcheck unavailable');
  return r.json();
}
createServer(async (req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  const page=(text)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fitcheck partner example</title><h1>${safe(sku)}</h1><p>${safe(text)}</p><form method="post" action="/start"><button>Find my size</button></form></html>`);};
  try {
    const url=new URL(req.url,merchant);
    if(req.method==='POST'&&url.pathname==='/start'){
      if(req.headers.origin!==merchant.origin){res.writeHead(403).end();return;}
      const state=randomBytes(32).toString('hex'), callback=new URL('/return',merchant);callback.searchParams.set('state',state);
      const r=await call('/v1/sessions',{productId:sku,returnUrl:callback.href,garmentUrl:process.env.MERCHANT_GARMENT_URL});
      const target=new URL(r.scanPath,service);if(target.origin!==service.origin)throw Error();
      res.writeHead(303,{Location:target.href,'Set-Cookie':`__Host-fit_state=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=1800`}).end();return;
    }
    if(req.method==='GET'&&url.pathname==='/return'){
      const state=url.searchParams.get('state')??'',cookie=(req.headers.cookie??'').match(/(?:^|; )__Host-fit_state=([a-f0-9]{64})(?:;|$)/)?.[1];
      if(!cookie||!/^[a-f0-9]{64}$/.test(state)||!timingSafeEqual(Buffer.from(cookie),Buffer.from(state))){res.writeHead(400).end('Reopen Fitcheck from the product.');return;}
      res.setHeader('Set-Cookie','__Host-fit_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
      const r=await call('/v1/results',{resultCode:url.searchParams.get('result_code')});page(r.status==='ready'&&r.productId===sku?`Recommended size: ${r.size}`:'Use the store’s usual size guide.');return;
    }
    if(req.method==='GET'&&url.pathname==='/'){page('See a style preview or check a saved fit.');return;}res.writeHead(404).end();
  }catch{res.statusCode=503;page('Fitcheck is unavailable. Use the store’s usual size guide.');}
}).listen(Number(process.env.PORT)||3100,'127.0.0.1');
