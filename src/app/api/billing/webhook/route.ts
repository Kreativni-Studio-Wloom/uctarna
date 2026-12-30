import { productionBilling } from '@/lib/billingPlan';
import { adminDb } from '@/lib/firebase-admin';
import { billingConfigured, stripe, sync } from '@/lib/server/stripe';

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  let event;
  try {
    event = stripe().webhooks.constructEvent(
      await req.text(),
      req.headers.get('stripe-signature') || '',
      secret,
    );
  } catch {
    return new Response(null, { status: 400 });
  }
  if (event.livemode !== productionBilling) return new Response(null, { status: 400 });
  const obj = event.data.object;
  if ('customer' in obj && typeof obj.customer === 'string') {
    if (!billingConfigured()) return new Response(null, {status:503});
    const accounts = await adminDb.collection('billing').where('customer', '==', obj.customer).get();
    for (const doc of accounts.docs) await sync(doc.id);
  }
  return new Response(null, { status: 204 });
}
