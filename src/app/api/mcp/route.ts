import { handleMcpPost, mcpMethodNotAllowed, mcpOptions } from '@/lib/mcp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'fra1';
export const maxDuration = 120;

/** MCP server Účtárny (Streamable HTTP). Klíč v hlavičce Authorization: Bearer uct_mcp_… */
export async function POST(request: Request) {
  return handleMcpPost(request);
}

export const GET = mcpMethodNotAllowed;
export const DELETE = mcpMethodNotAllowed;
export const OPTIONS = mcpOptions;
