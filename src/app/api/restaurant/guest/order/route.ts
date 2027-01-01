import { z } from 'zod';
import { ID_RE } from '@/lib/eet/db';
import { parseJson } from '@/lib/eet/http';
import { guestErrorReply, guestJson, setGuestCookie } from '@/lib/restaurant/guestHttp';
import { placeGuestOrder } from '@/lib/restaurant/guestOrder';
import {
  GUEST_ORDER_COOKIE_PREFIX,
  GUEST_TOKEN_RE,
  clientIpFromRequest,
  guestRateLimit,
  resolveValidQrToken,
} from '@/lib/restaurant/guestStore';

const orderSchema = z.object({
  requestId: z.string().uuid(),
  token: z.string().regex(GUEST_TOKEN_RE, 'Neplatný QR kód.'),
  expectedBaseCents: z.number().int().positive(),
  tipPercent: z.number().int().optional(),
  share: z
    .object({
      billId: z.string().regex(ID_RE),
      revision: z.number().int(),
      selected: z.array(z.string().regex(ID_RE)).min(1).max(500).optional(),
      amountCents: z.number().int().positive().optional(),
    })
    .optional(),
  guests: z.number().int().min(1).max(20).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().regex(ID_RE),
        quantity: z.number().int().min(1).max(20),
        note: z.string().max(160).optional(),
        extras: z
          .array(
            z.object({
              productId: z.string().regex(ID_RE),
              quantity: z.number().int().min(1).max(5).optional(),
            }),
          )
          .max(15)
          .optional(),
      }),
    )
    .max(60),
});

export async function POST(request: Request) {
  try {
    const ip = clientIpFromRequest(request);
    await guestRateLimit(`order:ip:${ip}`, 90, 300);

    const body = await parseJson(request, orderSchema);
    const qr = await resolveValidQrToken(body.token);
    await guestRateLimit(`order:tok:${qr.tokenDoc.tokenHash}`, 20, 300);

    const result = await placeGuestOrder({
      qr,
      requestId: body.requestId,
      share: body.share,
      tipPercent: body.tipPercent,
      expectedBaseCents: body.expectedBaseCents,
      guests: body.guests,
      items: body.items,
    });

    const res = guestJson(result, 201);
    setGuestCookie(res, `${GUEST_ORDER_COOKIE_PREFIX}${result.orderId}`, result.orderSecret, 24 * 60 * 60);
    return res;
  } catch (e) {
    return guestErrorReply(e, 'guest/order POST');
  }
}
