import { guestErrorReply, guestJson } from '@/lib/restaurant/guestHttp';
import { handleConnectedAccountWebhook } from '@/lib/restaurant/guestStripe';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('stripe-signature') ?? '';
    const result = await handleConnectedAccountWebhook({ rawBody, signature });
    return guestJson(result, result.status);
  } catch (e) {
    return guestErrorReply(e, 'stripe/webhook POST');
  }
}
