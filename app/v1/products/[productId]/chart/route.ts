import { partnerResponse } from '@/lib/partner-runtime';

export function PUT(request: Request): Promise<Response> {
  return partnerResponse(request);
}
