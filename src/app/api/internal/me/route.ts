import { NextResponse } from 'next/server';
import { createApiAssertion, getInternalApiUrl } from '@/lib/auth/api-assertion';
import { getCurrentAppUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getCurrentAppUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const assertion = await createApiAssertion(user.authUserId);
  const response = await fetch(new URL('/api/v1/auth/me', getInternalApiUrl()), {
    headers: { authorization: `Bearer ${assertion}` },
    cache: 'no-store',
  });

  return new NextResponse(response.body, {
    status: response.status,
    headers: { 'content-type': response.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' },
  });
}
