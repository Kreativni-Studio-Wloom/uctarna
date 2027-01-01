import { z } from 'zod';
import { ID_RE } from '@/lib/eet/db';
import { parseJson } from '@/lib/eet/http';
import { guestErrorReply, guestJson, readOrderSecret } from '@/lib/restaurant/guestHttp';
import { GUEST_TOKEN_RE, clientIpFromRequest, guestRateLimit } from '@/lib/restaurant/guestStore';
import { createGuestStripeCheckout, resolveConnectAppOrigin } from '@/lib/restaurant/guestStripe';

const checkoutSchema = z.object({
  orderId: z.string().regex(ID_RE),
  orderSecret: z.string().min(16).max(128).optional(),
  token: z.string().regex(GUEST_TOKEN_RE, 'Neplatný QR kód.'),
});

export async function POST(request: Request) {
  try {
    const ip = clientIpFromRequest(request);
    await guestRateLimit(`checkout:ip:${ip}`, 90, 300);

    const body = await parseJson(request, checkoutSchema);
    const orderSecret = readOrderSecret(request, body.orderId, body.orderSecret) ?? '';
    await guestRateLimit(`checkout:ord:${body.orderId}`, 10, 300);

    const origin = resolveConnectAppOrigin(request);
    const result = await createGuestStripeCheckout({
      orderId: body.orderId,
      orderSecret,
      rawToken: body.token,
      origin,
    });

    return guestJson(result);
  } catch (e) {
    return guestErrorReply(e, 'guest/checkout POST');
  }
}
