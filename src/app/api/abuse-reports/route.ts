import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const maxBytes = 16 * 1024;
  const declaredSize = Number(request.headers.get('content-length') ?? 0);
  if (declaredSize > maxBytes) return NextResponse.json({ message: 'Request body is too large.' }, { status: 413 });

  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return NextResponse.json({ message: 'Request body is too large.' }, { status: 413 });
      }
      chunks.push(value);
    }
  } catch {
    return NextResponse.json({ message: 'The request body could not be read.' }, { status: 400 });
  } finally {
    reader?.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const body = Buffer.from(bytes);

  let target: URL;
  try {
    target = new URL('/api/v1/abuse-reports', process.env.API_INTERNAL_URL ?? 'http://localhost:4000');
  } catch {
    return NextResponse.json({ message: 'The Abuse Reporting service is not configured.' }, { status: 503 });
  }

  try {
    const response = await fetch(target, {
      method: 'POST',
      headers: { 'content-type': request.headers.get('content-type') ?? 'application/json', accept: 'application/json' },
      body,
      cache: 'no-store',
    });
    return new Response(response.body, {
      status: response.status,
      headers: { 'content-type': response.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' },
    });
  } catch {
    return NextResponse.json({ message: 'The Abuse Reporting service is temporarily unavailable.' }, { status: 502 });
  }
}
