import { CORS_HEADERS, exchangeToken, oauthErrorReply, oauthJson } from '@/lib/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function readForm(request: Request): Promise<URLSearchParams> {
  const type = request.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)]));
  }
  return new URLSearchParams(await request.text());
}

/** Token endpoint: authorization_code (+PKCE) a refresh_token. */
export async function POST(request: Request) {
  try {
    return oauthJson(await exchangeToken(await readForm(request)));
  } catch (e) {
    return oauthErrorReply(e, 'token');
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
