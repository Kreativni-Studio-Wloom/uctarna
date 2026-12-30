import { z } from 'zod';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { ID_RE } from '@/lib/eet/db';
import { createStoreInvite } from '@/lib/employees/server';
import { ASSIGNABLE_PRESETS, PERMISSION_KEYS } from '@/lib/employees/permissions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const permissionsSchema = z
  .record(z.enum(PERMISSION_KEYS), z.boolean())
  .optional();

const schema = z.object({
  storeId: z.string().regex(ID_RE),
  email: z.string().trim().email('Zadejte platný e-mail.').max(200),
  preset: z.enum(ASSIGNABLE_PRESETS).optional(),
  permissions: permissionsSchema,
  note: z.string().trim().max(80).optional(),
});



/** POST /api/employees/invite – majitel pozve zaměstnance do konkrétní prodejny. */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    const body = await parseJson(request, schema);
    const result = await createStoreInvite({
      ownerUid: uid,
      storeId: body.storeId,
      email: body.email,
      preset: body.preset,
      permissions: body.permissions,
      note: body.note ?? null,
      origin: new URL(process.env.STRIPE_APP_URL || 'https://app.uctarna.eu').origin,
    });
    return reply(result, 201);
  } catch (e) {
    return errorReply(e, 'employees/invite POST');
  }
}
