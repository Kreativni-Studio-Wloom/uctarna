import { CORS_HEADERS, authorizationServerMetadata, oauthJson, publicOrigin } from '@/lib/mcp/oauth';

export const dynamic = 'force-dynamic';

/** RFC 8414 – metadata autorizačního serveru. */
export function GET(request: Request) {
  return oauthJson(authorizationServerMetadata(publicOrigin(request)));
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
