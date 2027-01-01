import { z } from 'zod';
import { ID_RE } from '@/lib/eet/db';
import { parseJson } from '@/lib/eet/http';
import { guestErrorReply, guestJson } from '@/lib/restaurant/guestHttp';
import { requireStaffGuestAccess } from '@/lib/restaurant/guestStore';
import { syncOwnerStripeAccount } from '@/lib/restaurant/guestStripe';

const syncSchema = z.object({
  storeId: z.string().regex(ID_RE),
  ownerUid: z.string().regex(ID_RE).optional(),
});

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, syncSchema);
    const access = await requireStaffGuestAccess(request, body.storeId, body.ownerUid, {
      ownerOnly: true,
    });
    const stripe = await syncOwnerStripeAccount({
      ownerUid: access.ownerUid,
      storeId: access.storeId,
      actorUid: access.actorUid,
    });
    return guestJson({ stripe });
  } catch (e) {
    return guestErrorReply(e, 'stripe/sync POST');
  }
}
