import { requirePlan } from '@/lib/server/plan';
import { z } from 'zod';
import { FieldValue, type Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { LINK_CODE_PREFIX, MAX_ACCOUNTS_PER_KEY, MCP_KEYS, MCP_LINK_CODES, hashKey, looksLikeKey, type McpKeyDoc } from '@/lib/mcp/keys';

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
    await requirePlan(uid);
    const { key } = await parseJson(request, Body);
    const isLinkCode = key.startsWith(LINK_CODE_PREFIX);
    if (!isLinkCode && !looksLikeKey(key)) {
      throw new HttpError(400, 'invalid_key', 'Vložte MCP klíč (uct_mcp_…) nebo kód pro připojení (uct_link_…).');
    }

    await adminDb.runTransaction(async (tx) => {
      let keyId = hashKey(key);
      const codeRef = adminDb.collection(MCP_LINK_CODES).doc(hashKey(key));
      if (isLinkCode) {
        const codeSnap = await tx.get(codeRef);
        const code = codeSnap.data() as { keyId: string; expiresAt: Timestamp } | undefined;
        if (!code || code.expiresAt.toMillis() < Date.now()) {
          throw new HttpError(404, 'code_not_found', 'Kód pro připojení je neplatný nebo vypršel.');
        }
        keyId = code.keyId;
      }
      const ref = adminDb.collection(MCP_KEYS).doc(keyId);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpError(404, 'key_not_found', 'Klíč neexistuje nebo byl zrušen.');
      const data = snap.data() as McpKeyDoc;
      if (data.uids.includes(uid)) throw new HttpError(409, 'already_linked', 'Tento účet už je ke klíči připojený.');
      if (data.uids.length >= MAX_ACCOUNTS_PER_KEY) {
        throw new HttpError(400, 'too_many_accounts', `Klíč může mít nejvýš ${MAX_ACCOUNTS_PER_KEY} účtů.`);
      }
      tx.update(ref, { uids: FieldValue.arrayUnion(uid) });
      if (isLinkCode) tx.delete(codeRef);
    });
    return reply({ ok: true });
  } catch (e) {
    return errorReply(e, 'mcp-keys/link');
  }
}
