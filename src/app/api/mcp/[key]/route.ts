import { handleMcpPost, mcpMethodNotAllowed, mcpOptions } from '@/lib/mcp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'fra1';
export const maxDuration = 120;

/** Varianta s klíčem v URL pro klienty bez vlastních hlaviček (konektory Claude.ai). */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return handleMcpPost(request, decodeURIComponent(key));
}

export const GET = mcpMethodNotAllowed;
export const DELETE = mcpMethodNotAllowed;
export const OPTIONS = mcpOptions;
