import { z } from 'zod';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { HttpError, ID_RE } from '@/lib/eet/db';
import { revokeStoreMember, updateStoreMember } from '@/lib/employees/server';
import { ASSIGNABLE_PRESETS, PERMISSION_KEYS } from '@/lib/employees/permissions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z.object({
  storeId: z.string().regex(ID_RE),
  preset: z.enum(ASSIGNABLE_PRESETS).optional(),
  permissions: z.record(z.enum(PERMISSION_KEYS), z.boolean()).optional(),
  note: z.string().trim().max(80).nullable().optional(),
});

const deleteSchema = z.object({
  storeId: z.string().regex(ID_RE),
});

/** PATCH /api/employees/[memberUid] – upraví roli / granulární oprávnění / poznámku zaměstnance. */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ memberUid: string }> }
) {
  try {
    const uid = await requireUser(request);
    const { memberUid } = await params;
    if (!ID_RE.test(memberUid)) {
      throw new HttpError(400, 'invalid_member', 'Neplatné ID zaměstnance.');
    }
    const body = await parseJson(request, patchSchema);
    const member = await updateStoreMember({
      ownerUid: uid,
      storeId: body.storeId,
      memberUid,
      preset: body.preset,
      permissions: body.permissions,
      note: body.note,
    });
    return reply({ member });
  } catch (e) {
    return errorReply(e, 'employees/[memberUid] PATCH');
  }
}

/** DELETE /api/employees/[memberUid] – okamžitě odebere zaměstnanci přístup k prodejně. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ memberUid: string }> }
) {
  try {
    const uid = await requireUser(request);
    const { memberUid } = await params;
    if (!ID_RE.test(memberUid)) {
      throw new HttpError(400, 'invalid_member', 'Neplatné ID zaměstnance.');
    }
    const { storeId } = await parseJson(request, deleteSchema);
    await revokeStoreMember(uid, storeId, memberUid);
    return reply({ ok: true });
  } catch (e) {
    return errorReply(e, 'employees/[memberUid] DELETE');
  }
}
