import { forwardContactsApi } from '@/lib/contacts-api-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ path: string[] }> };
async function handle(request: Request, context: RouteContext) {
  const { path } = await context.params;
  return forwardContactsApi(request, path);
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
