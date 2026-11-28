import { CORS_HEADERS, authorizationServerMetadata, oauthJson, publicOrigin } from '@/lib/mcp/oauth';

export const dynamic = 'force-dynamic';

/** Někteří MCP klienti zkouší jen OpenID discovery – vracíme stejná OAuth metadata. */
export function GET(request: Request) {
  return oauthJson(authorizationServerMetadata(publicOrigin(request)));
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
