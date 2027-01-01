import { reconcileGuestCheckoutStatus } from '@/lib/restaurant/guestStripe';
import { guestErrorReply, guestJson, readOrderSecret } from '@/lib/restaurant/guestHttp';
import { getGuestOrderView } from '@/lib/restaurant/guestOrder';
import { clientIpFromRequest, guestRateLimit } from '@/lib/restaurant/guestStore';
import { isStripeConnectConfigured, isStripeConnectWebhookConfigured } from '@/lib/restaurant/guestConnect';

export async function GET(request: Request, context: { params: Promise<{ orderId: string }> }) {
  try {
    const ip = clientIpFromRequest(request);
    await guestRateLimit(`order-view:ip:${ip}`, 120, 60);

    const { orderId } = await context.params;
    const url = new URL(request.url);
    const orderSecret = readOrderSecret(request, orderId);

    const initial = await getGuestOrderView({ orderId, orderSecret });

    if (
      url.searchParams.get('sync') === '1' &&
      initial.orderDoc.status === 'checkout_pending' &&
      initial.orderDoc.stripeSessionId
    ) {
      try {
        await reconcileGuestCheckoutStatus({ orderDoc: initial.orderDoc });
      } catch (syncErr) {
        console.warn('Restaurant guest order sync warning:', syncErr);
      }
      const refreshed = await getGuestOrderView({ orderId, orderSecret });
      return guestJson({ order: refreshed.view });
    }

    if (
      initial.view.canPay &&
      initial.view.status === 'approved' &&
      (!isStripeConnectConfigured() || !isStripeConnectWebhookConfigured())
    ) {
      initial.view.canPay = false;
      initial.view.payBlockedReason = 'Online platba není dostupná. Zaplaťte prosím u obsluhy.';
    }
    return guestJson({ order: initial.view });
  } catch (e) {
    return guestErrorReply(e, 'guest/order/[orderId] GET');
  }
}
