import { z } from 'zod';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { acceptStoreInvite, previewStoreInvite, TOKEN_RE } from '@/lib/employees/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const acceptSchema = z.object({
  token: z.string().regex(TOKEN_RE, 'Neplatný odkaz pozvánky.'),
});

/** GET /api/employees/accept?token=... – bezpečný náhled pozvánky před přijetím. */
export async function GET(request: Request) {
  try {
    const token = new URL(request.url).searchParams.get('token') ?? '';
    if (!TOKEN_RE.test(token)) {
      throw new HttpError(404, 'invite_invalid', 'Neplatný odkaz pozvánky.');
    }
    const invite = await previewStoreInvite(token);
    return reply({ invite });
  } catch (e) {
    return errorReply(e, 'employees/accept GET');
  }
}

/** POST /api/employees/accept – jednorázové přijetí pozvánky přihlášeným uživatelem se shodným e-mailem. */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    const { token } = await parseJson(request, acceptSchema);
    const result = await acceptStoreInvite(token, uid);
    return reply(result);
  } catch (e) {
    return errorReply(e, 'employees/accept POST');
  }
}
