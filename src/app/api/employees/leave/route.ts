import { z } from 'zod';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { ID_RE } from '@/lib/eet/db';
import { leaveStoreMembership } from '@/lib/employees/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  ownerUid: z.string().regex(ID_RE),
  storeId: z.string().regex(ID_RE),
});

/** POST /api/employees/leave – zaměstnanec dobrovolně opustí sdílenou prodejnu. */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    const { ownerUid, storeId } = await parseJson(request, schema);
    await leaveStoreMembership(uid, ownerUid, storeId);
    return reply({ ok: true });
  } catch (e) {
    return errorReply(e, 'employees/leave POST');
  }
}
