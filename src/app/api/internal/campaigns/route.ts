import { forwardContactsApi } from '@/lib/contacts-api-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return forwardContactsApi(request, ['campaigns']);
}

export function POST(request: Request) {
  return forwardContactsApi(request, ['campaigns']);
}
