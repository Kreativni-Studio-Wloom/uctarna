import { errorReply, reply, requireUser } from '@/lib/eet/http';
import { listEmployeeMemberships } from '@/lib/employees/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/employees/memberships – aktivní sdílené prodejny přihlášeného zaměstnance. */
export async function GET(request: Request) {
  try {
    const uid = await requireUser(request);
    const memberships = await listEmployeeMemberships(uid);
    return reply({ memberships });
  } catch (e) {
    return errorReply(e, 'employees/memberships GET');
  }
}
