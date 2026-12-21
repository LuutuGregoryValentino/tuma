import 'server-only';
import { NextResponse } from 'next/server';
import { createApiAssertion, getInternalApiUrl } from '@/lib/auth/api-assertion';
import { getCurrentAppUser } from '@/lib/auth';

const MAX_MULTIPART_BODY = 5 * 1024 * 1024 + 64 * 1024;
const MAX_JSON_BODY = 1024 * 1024;

async function readBoundedBody(request: Request, maxBytes: number) {
  const declaredSize = Number(request.headers.get('content-length') ?? 0);
  if (declaredSize > maxBytes) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}

export async function forwardContactsApi(request: Request, path: string[] = []) {
  let user: Awaited<ReturnType<typeof getCurrentAppUser>>;
  try {
    user = await getCurrentAppUser();
  } catch {
    return NextResponse.json({ message: 'Your session could not be verified. Please refresh and try again.' }, { status: 503 });
  }
  if (!user) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });

  const maxBody = path.join('/') === 'imports/preview' ? MAX_MULTIPART_BODY : MAX_JSON_BODY;
  const method = request.method.toUpperCase();
  let body: Uint8Array | null | undefined;
  try {
    body = method === 'GET' || method === 'HEAD' ? undefined : await readBoundedBody(request, maxBody);
  } catch {
    return NextResponse.json({ message: 'The request body could not be read. Please retry the request.' }, { status: 400 });
  }
  if (body === null) return NextResponse.json({ message: 'Request body is too large.' }, { status: 413 });

  try {
    const assertion = await createApiAssertion(user.authUserId);
    const isCampaignRoute = path[0] === 'campaigns';
    const isListRoute = path[0] === 'contact-lists';
    const isAdminRoute = path[0] === 'admin';
    const isReportsRoute = path[0] === 'reports';
    const routeRoot = isCampaignRoute ? '/api/v1/campaigns' : isListRoute ? '/api/v1/contact-lists' : isAdminRoute ? '/api/v1/admin' : isReportsRoute ? '/api/v1/reports' : '/api/v1/contacts';
    const routePath = isCampaignRoute || isListRoute || isAdminRoute || isReportsRoute ? path.slice(1) : path;
    const suffix = routePath.length ? `/${routePath.map(encodeURIComponent).join('/')}` : '';
    const target = new URL(`${routeRoot}${suffix}`, getInternalApiUrl());
    target.search = new URL(request.url).search;
    const apiResponse = await fetch(target, {
      method,
      headers: {
        authorization: `Bearer ${assertion}`,
        ...(request.headers.get('content-type') ? { 'content-type': request.headers.get('content-type')! } : {}),
        accept: request.headers.get('accept') ?? '*/*',
      },
      ...(body ? { body: Buffer.from(body) } : {}),
      cache: 'no-store',
    });
    const headers = new Headers({ 'cache-control': 'no-store' });
    for (const name of ['content-type', 'content-disposition']) {
      const value = apiResponse.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(apiResponse.body, { status: apiResponse.status, headers });
  } catch {
    return NextResponse.json({ message: path[0] === 'campaigns' ? 'The Campaigns service is temporarily unavailable.' : path[0] === 'reports' ? 'The Reports service is temporarily unavailable.' : path[0] === 'admin' ? 'The Admin service is temporarily unavailable.' : 'The Contacts service is temporarily unavailable.' }, { status: 502 });
  }
}
