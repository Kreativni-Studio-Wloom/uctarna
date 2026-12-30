import { requirePlan } from '@/lib/server/plan';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { errorReply, reply, requireUser } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { MCP_KEYS, type McpKeyDoc } from '@/lib/mcp/keys';
import { deleteTokensForKey } from '@/lib/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * DELETE /api/mcp-keys/{keyId} – vlastník klíč zruší úplně (přestane fungovat všude),
 * připojený účet se jen odpojí. Vlastník může `?uid=` odpojit konkrétní účet.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ keyId: string }> }) {
  try {
    const uid = await requireUser(request);
    await requirePlan(uid);
    const { keyId } = await params;
    if (!/^[a-f0-9]{64}$/.test(keyId)) throw new HttpError(404, 'key_not_found', 'Klíč neexistuje.');
    const target = new URL(request.url).searchParams.get('uid');

    const ref = adminDb.collection(MCP_KEYS).doc(keyId);
    const snap = await ref.get();
    const data = snap.data() as McpKeyDoc | undefined;
    if (!data || !data.uids.includes(uid)) throw new HttpError(404, 'key_not_found', 'Klíč neexistuje.');

    if (data.ownerUid === uid) {
      if (target && target !== uid) {
        await ref.update({ uids: FieldValue.arrayRemove(target) });
        return reply({ ok: true, removed: 'account' });
      }
      await ref.delete();
      await deleteTokensForKey(keyId);
      return reply({ ok: true, removed: 'key' });
    }

    if (target && target !== uid) throw new HttpError(403, 'forbidden', 'Odpojit jiné účty může jen vlastník klíče.');
    await ref.update({ uids: FieldValue.arrayRemove(uid) });
    return reply({ ok: true, removed: 'account' });
  } catch (e) {
    return errorReply(e, 'mcp-keys/delete');
  }
}
