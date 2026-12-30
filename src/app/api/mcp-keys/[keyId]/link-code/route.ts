import { requirePlan } from '@/lib/server/plan';
import { createHash, randomBytes } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { errorReply, reply, requireUser } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { MCP_KEYS, MCP_LINK_CODES, LINK_CODE_PREFIX, LINK_CODE_TTL_MIN, type McpKeyDoc } from '@/lib/mcp/keys';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/mcp-keys/{keyId}/link-code – vlastník vygeneruje jednorázový kód (platí 15 min),
 * kterým se k jeho klíči připojí další účet. Hodí se hlavně u klíčů z OAuth konektoru,
 * kde celý klíč nikdo nezná.
 */
export async function POST(request: Request, { params }: { params: Promise<{ keyId: string }> }) {
  try {
    const uid = await requireUser(request);
    await requirePlan(uid);
    const { keyId } = await params;
    if (!/^[a-f0-9]{64}$/.test(keyId)) throw new HttpError(404, 'key_not_found', 'Klíč neexistuje.');
    const snap = await adminDb.collection(MCP_KEYS).doc(keyId).get();
    const data = snap.data() as McpKeyDoc | undefined;
    if (!data || data.ownerUid !== uid) throw new HttpError(404, 'key_not_found', 'Kód pro připojení může vytvořit jen vlastník klíče.');

    const code = LINK_CODE_PREFIX + randomBytes(12).toString('base64url');
    const expiresAt = Timestamp.fromMillis(Date.now() + LINK_CODE_TTL_MIN * 60 * 1000);
    await adminDb
      .collection(MCP_LINK_CODES)
      .doc(createHash('sha256').update(code).digest('hex'))
      .create({ keyId, createdBy: uid, expiresAt });
    return reply({ code, expiresAt: expiresAt.toDate().toISOString() });
  } catch (e) {
    return errorReply(e, 'mcp-keys/link-code');
  }
}
