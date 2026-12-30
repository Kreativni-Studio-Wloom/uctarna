import { errorReply, reply, requireUser } from '@/lib/eet/http';
import { HttpError, ID_RE } from '@/lib/eet/db';
import { listStoreStaff } from '@/lib/employees/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/employees?storeId=... – majitel načte zaměstnance a čekající pozvánky prodejny. */
export async function GET(request: Request) {
  try {
    const uid = await requireUser(request);
    const storeId = new URL(request.url).searchParams.get('storeId') ?? '';
    if (!ID_RE.test(storeId)) {
      throw new HttpError(400, 'invalid_store', 'Chybí nebo neplatné ID prodejny.');
    }
    const staff = await listStoreStaff(uid, storeId);
    return reply(staff);
  } catch (e) {
    return errorReply(e, 'employees GET');
  }
}
