import { PartnerError } from '../partner-service';
export async function readInput(request: Request, limit=1_650_000): Promise<Record<string, unknown>> {
  const reader=request.body?.getReader();
  if (!reader) throw new PartnerError('Missing request.',400);
  const chunks: Uint8Array[]=[]; let bytes=0;
  while (true) { const {done,value}=await reader.read(); if(done) break; bytes+=value.byteLength;
    if(bytes>limit){ await reader.cancel(); throw new PartnerError('Upload is too large.',413); } chunks.push(value); }
  try { const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(result && typeof result==='object' && !Array.isArray(result)) return result;
  } catch { /* Do not echo data or parser errors. */ }
  throw new PartnerError('Bad JSON.',400);
}
