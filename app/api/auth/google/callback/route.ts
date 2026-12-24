import { googleCallback } from '@/lib/passport/google-oauth';
export const runtime = 'nodejs';
export function GET(request: Request) { return googleCallback(request); }
