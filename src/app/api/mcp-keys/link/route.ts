import { z } from 'zod';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { MAX_ACCOUNTS_PER_KEY, MCP_KEYS, hashKey, looksLikeKey, type McpKeyDoc } from '@/lib/mcp/keys';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ key: z.string().trim().min(10).max(200) });

/**
 * POST /api/mcp-keys/link – připojí přihlášený účet k existujícímu klíči.
 * Kdo zná celý klíč a je přihlášený do účtu, tím dává klíči přístup k tomuto účtu.
 */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    const { key } = await parseJson(request, Body);
    if (!looksLikeKey(key)) throw new HttpError(400, 'invalid_key', 'Tohle nevypadá jako MCP klíč Účtárny (začíná uct_mcp_).');

    const ref = adminDb.collection(MCP_KEYS).doc(hashKey(key));
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpError(404, 'key_not_found', 'Klíč neexistuje nebo byl zrušen.');
      const data = snap.data() as McpKeyDoc;
      if (data.uids.includes(uid)) throw new HttpError(409, 'already_linked', 'Tento účet už je ke klíči připojený.');
      if (data.uids.length >= MAX_ACCOUNTS_PER_KEY) {
        throw new HttpError(400, 'too_many_accounts', `Klíč může mít nejvýš ${MAX_ACCOUNTS_PER_KEY} účtů.`);
      }
      tx.update(ref, { uids: FieldValue.arrayUnion(uid) });
    });
    return reply({ ok: true });
  } catch (e) {
    return errorReply(e, 'mcp-keys/link');
  }
}
