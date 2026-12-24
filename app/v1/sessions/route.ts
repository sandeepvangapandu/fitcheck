import { partnerResponse } from '@/lib/partner-runtime';

export function POST(request: Request): Promise<Response> {
  return partnerResponse(request);
}
