import { CORS_HEADERS, oauthJson, protectedResourceMetadata, publicOrigin } from '@/lib/mcp/oauth';

export const dynamic = 'force-dynamic';

/** RFC 9728 – metadata chráněného zdroje (MCP server /api/mcp). */
export function GET(request: Request) {
  return oauthJson(protectedResourceMetadata(publicOrigin(request)));
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
