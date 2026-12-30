import { z } from 'zod';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { HttpError, ID_RE } from '@/lib/eet/db';
import { cancelStoreInvite, resendStoreInvite } from '@/lib/employees/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  storeId: z.string().regex(ID_RE),
});



/** POST /api/employees/invite/[inviteId] – znovu pošle pozvánku s novým jednorázovým tokenem. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ inviteId: string }> }
) {
  try {
    const uid = await requireUser(request);
    const { inviteId } = await params;
    if (!ID_RE.test(inviteId)) {
      throw new HttpError(400, 'invalid_invite_id', 'Neplatné ID pozvánky.');
    }
    const { storeId } = await parseJson(request, schema);
    const result = await resendStoreInvite({
      ownerUid: uid,
      storeId,
      inviteId,
      origin: new URL(process.env.STRIPE_APP_URL || 'https://app.uctarna.eu').origin,
    });
    return reply(result);
  } catch (e) {
    return errorReply(e, 'employees/invite/[inviteId] POST');
  }
}

/** DELETE /api/employees/invite/[inviteId] – zruší čekající pozvánku. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ inviteId: string }> }
) {
  try {
    const uid = await requireUser(request);
    const { inviteId } = await params;
    if (!ID_RE.test(inviteId)) {
      throw new HttpError(400, 'invalid_invite_id', 'Neplatné ID pozvánky.');
    }
    const { storeId } = await parseJson(request, schema);
    await cancelStoreInvite(uid, storeId, inviteId);
    return reply({ ok: true });
  } catch (e) {
    return errorReply(e, 'employees/invite/[inviteId] DELETE');
  }
}
