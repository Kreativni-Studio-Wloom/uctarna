import 'server-only';
import { resolveMcpKey } from '@/lib/mcp/keys';
import { callTool, listToolsForMcp } from '@/lib/mcp/tools';

/*
 * Bezstavový MCP server (Streamable HTTP, odpovědi jako application/json).
 * Autorizace: `Authorization: Bearer uct_mcp_…`, nebo klíč v URL /api/mcp/{klíč}
 * pro klienty, kteří neumí vlastní hlavičky (konektory v Claude.ai).
 */

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'uctarna', title: 'Účtárna', version: '1.0.0' };
const INSTRUCTIONS =
  'MCP server pokladního systému Účtárna. Klíč může mít přístup k více účtům; nejdřív zavolej list_stores a dál používej storeId. ' +
  'Částky jsou v Kč (EUR doklady přepočtené kurzem z dokladu), časy v Europe/Prague. Testovací prodeje (isTest) nejsou tržby a ve výchozím stavu se nezapočítávají. ' +
  'Nástroje, které něco mění nebo odesílají (confirmed), volej nejdřív s confirmed=false, ukaž náhled a s confirmed=true až po výslovném souhlasu uživatele.';

type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });

const rpcError = (id: RpcRequest['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function handleOne(msg: RpcRequest, uids: string[]): Promise<object | null> {
  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') {
    // Odpověď klienta (např. na ping) nebo nesmysl – nic nevracíme.
    return msg && 'id' in msg && !('result' in msg || 'error' in msg) ? rpcError(msg.id, -32600, 'Invalid Request') : null;
  }
  const isNotification = msg.id === undefined;
  const ok = (result: unknown) => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, result });

  switch (msg.method) {
    case 'initialize': {
      const requested = String(msg.params?.protocolVersion ?? '');
      return ok({
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: listToolsForMcp() });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const out = await callTool({ uids }, name, msg.params?.arguments);
      if ('unknown' in out) return isNotification ? null : rpcError(msg.id, -32602, `Neznámý nástroj: ${name}`);
      const text = JSON.stringify(out.result, null, 2);
      return ok({
        content: [{ type: 'text', text }],
        ...(out.result && typeof out.result === 'object' && !Array.isArray(out.result) ? { structuredContent: out.result } : {}),
        isError: out.isError,
      });
    }
    case 'resources/list':
      return ok({ resources: [] });
    case 'prompts/list':
      return ok({ prompts: [] });
    default:
      if (msg.method.startsWith('notifications/')) return null;
      return isNotification ? null : rpcError(msg.id, -32601, `Metoda není podporovaná: ${msg.method}`);
  }
}

export async function handleMcpPost(request: Request, keyFromPath?: string): Promise<Response> {
  const header = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const access = await resolveMcpKey(keyFromPath ?? header);
  if (!access) {
    return json(rpcError(null, -32001, 'Neplatný nebo zrušený MCP klíč. Vytvořte ho v Účtárně: Nastavení uživatele → MCP přístup.'), 401, {
      'WWW-Authenticate': 'Bearer realm="uctarna-mcp"',
    });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(rpcError(null, -32700, 'Parse error'), 400);
  }

  if (Array.isArray(body)) {
    const results = (await Promise.all(body.map((m) => handleOne(m as RpcRequest, access.uids)))).filter(Boolean);
    return results.length ? json(results) : new Response(null, { status: 202 });
  }
  const result = await handleOne(body as RpcRequest, access.uids);
  return result ? json(result) : new Response(null, { status: 202 });
}

/** Server neposílá zprávy sám od sebe (žádný SSE stream) a nedrží relace. */
export function mcpMethodNotAllowed(): Response {
  return new Response(null, { status: 405, headers: { Allow: 'POST' } });
}
