import { z } from 'zod';
import { adminAuth } from '@/lib/firebase-admin';
import { ID_RE } from '@/lib/eet/db';
import { parseJson } from '@/lib/eet/http';
import { guestErrorReply, guestJson } from '@/lib/restaurant/guestHttp';
import { requireStaffGuestAccess } from '@/lib/restaurant/guestStore';
import {
  resolveConnectAppOrigin,
  startOwnerStripeOnboarding,
} from '@/lib/restaurant/guestStripe';

const onboardSchema = z.object({
  storeId: z.string().regex(ID_RE),
  ownerUid: z.string().regex(ID_RE).optional(),
  returnPath: z.string().max(300).optional(),
});

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, onboardSchema);
    const access = await requireStaffGuestAccess(request, body.storeId, body.ownerUid, {
      ownerOnly: true,
    });
    const userRecord = await adminAuth.getUser(access.ownerUid);
    const origin = resolveConnectAppOrigin(request);
    const storeName = typeof access.store.name === 'string' && access.store.name.trim()
      ? access.store.name.trim()
      : 'Restaurace';

    const result = await startOwnerStripeOnboarding({
      ownerUid: access.ownerUid,
      storeId: access.storeId,
      actorUid: access.actorUid,
      ownerEmail: userRecord.email ?? null,
      storeName,
      origin,
      returnPath: body.returnPath,
    });

    return guestJson(result);
  } catch (e) {
    return guestErrorReply(e, 'stripe/onboard POST');
  }
}
