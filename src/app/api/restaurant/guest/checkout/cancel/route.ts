import { z } from 'zod';
import { ID_RE } from '@/lib/eet/db';
import { parseJson } from '@/lib/eet/http';
import { guestErrorReply, guestJson, readOrderSecret } from '@/lib/restaurant/guestHttp';
import { clientIpFromRequest, guestRateLimit } from '@/lib/restaurant/guestStore';
import { cancelGuestStripeCheckout } from '@/lib/restaurant/guestStripe';

const cancelSchema = z.object({
  orderId: z.string().regex(ID_RE),
  orderSecret: z.string().min(16).max(128).optional(),
});

export async function POST(request: Request) {
  try {
    const ip = clientIpFromRequest(request);
    await guestRateLimit(`checkout-cancel:ip:${ip}`, 20, 300);

    const body = await parseJson(request, cancelSchema);
    const orderSecret = readOrderSecret(request, body.orderId, body.orderSecret) ?? '';
    const result = await cancelGuestStripeCheckout({
      orderId: body.orderId,
      orderSecret,
    });

    return guestJson(result);
  } catch (e) {
    return guestErrorReply(e, 'guest/checkout/cancel POST');
  }
}
