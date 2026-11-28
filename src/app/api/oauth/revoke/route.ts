import { CORS_HEADERS, revokeToken } from '@/lib/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** RFC 7009 – odvolání tokenu. Vždy 200, i u neznámého tokenu. */
export async function POST(request: Request) {
  const form = new URLSearchParams(await request.text().catch(() => ''));
  await revokeToken(form.get('token') ?? '').catch(() => undefined);
  return new Response(null, { status: 200, headers: CORS_HEADERS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
