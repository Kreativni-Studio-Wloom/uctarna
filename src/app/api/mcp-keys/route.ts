import { z } from 'zod';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { MAX_KEYS_PER_OWNER, MCP_KEYS, generateKey, listKeysForUser } from '@/lib/mcp/keys';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/mcp-keys – klíče, které účet vlastní nebo ke kterým je připojený. */
export async function GET(request: Request) {
  try {
    const uid = await requireUser(request);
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
    const { name } = await parseJson(request, CreateBody);

    const owned = await adminDb.collection(MCP_KEYS).where('ownerUid', '==', uid).count().get();
    if (owned.data().count >= MAX_KEYS_PER_OWNER) {
      throw new HttpError(400, 'too_many_keys', `Můžete mít nejvýš ${MAX_KEYS_PER_OWNER} MCP klíčů.`);
    }

    const key = generateKey();
    await adminDb.collection(MCP_KEYS).doc(key.id).create({
      ownerUid: uid,
      name,
      hint: key.hint,
      uids: [uid],
      createdAt: FieldValue.serverTimestamp(),
      lastUsedAt: null,
    });
    return reply({ key: key.raw, id: key.id });
  } catch (e) {
    return errorReply(e, 'mcp-keys/create');
  }
}
