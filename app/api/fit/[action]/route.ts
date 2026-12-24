import { passport } from '@/lib/passport/http';
export const runtime = 'nodejs';
export function POST(request:Request) { return passport(request); }
