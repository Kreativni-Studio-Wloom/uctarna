import { requirePlan } from '@/lib/server/plan';
import { z } from 'zod';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { createKeyForUser, listKeysForUser } from '@/lib/mcp/keys';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/mcp-keys – klíče, které účet vlastní nebo ke kterým je připojený. */
export async function GET(request: Request) {
  try {
    const uid = await requireUser(request);
    await requirePlan(uid);
    return reply({ keys: await listKeysForUser(uid) });
  } catch (e) {
    return errorReply(e, 'mcp-keys/list');
  }
}

const CreateBody = z.object({ name: z.string().trim().min(1).max(60) });

/** POST /api/mcp-keys – vytvoří nový klíč. Plný klíč vrací jen v této odpovědi. */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    await requirePlan(uid);
    const { name } = await parseJson(request, CreateBody);

    return reply(await createKeyForUser(uid, name));
  } catch (e) {
    return errorReply(e, 'mcp-keys/create');
  }
}
