import { CORS_HEADERS, OAuthError, oauthErrorReply, oauthJson, registerClient } from '@/lib/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** RFC 7591 – dynamická registrace veřejného klienta (Claude.ai, ChatGPT, Claude Code…). */
export async function POST(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new OAuthError(400, 'invalid_client_metadata', 'Neplatné JSON tělo.');
    }
    if (!body || typeof body !== 'object') throw new OAuthError(400, 'invalid_client_metadata', 'Neplatné tělo.');
    return oauthJson(await registerClient(body as Record<string, unknown>), 201);
  } catch (e) {
    return oauthErrorReply(e, 'register');
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
