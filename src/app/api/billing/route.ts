import { TERMS_VERSION } from '@/lib/legal';
import { productionBilling } from '@/lib/billingPlan';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { requireUser, reply, errorReply, assertEmailVerified } from '@/lib/eet/http';
import { billing } from '@/lib/server/plan';
import { billingConfigured, stripe, sync, prices } from '@/lib/server/stripe';

export async function POST(req: Request) {
  try {
    const uid = await requireUser(req);
    const { action } = await req.json();
    if (!['status', 'portal', 'year', 'month'].includes(action)) return reply({}, 400);
    if (!billingConfigured()) {
      return reply({ error: 'billing_unavailable' }, 503);
    }
    const state = await sync(uid);
    if (action === 'status') return reply({ state });
    const client = stripe();
    const origin = new URL(process.env.STRIPE_APP_URL!).origin;
    const ref = billing(uid);
    if (action === 'portal') {
      const customer = (await ref.get()).get('customer');
      if (!customer) return reply({}, 400);
      const session = await client.billingPortal.sessions.create({
        customer,
        return_url: origin + '/',
        locale: 'cs',
        configuration: productionBilling ? 'bpc_1UsPws0Ihf5n1nwAFUAvrXRH' : 'bpc_1UsN6i1mJZt5aFUGdevfWqIU',
      });
      return reply({ url: session.url });
    }
    if (action !== 'year' && action !== 'month') return reply({}, 400);
    const user = await adminAuth.getUser(uid);
    assertEmailVerified(user);
    const consent = await adminDb.collection('legalConsents').doc(uid).get();
    if (consent.get('termsVersion') !== TERMS_VERSION) return reply({ error: 'terms_required' }, 403);
    if (state && !['none', 'canceled', 'incomplete_expired'].includes(state.status)) return reply({}, 409);
    const customer = await adminDb.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      if (doc.get('deleting')) throw Error('Account closing');
      if (doc.get('customer')) return doc.get('customer') as string;
      const c = await client.customers.create(
        { email: user.email, metadata: { uid } },
        { idempotencyKey: 'customer-' + uid },
      );
      tx.set(ref, { customer: c.id }, { merge: true });
      return c.id;
    });
    const url = await adminDb.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      if (
        doc.get('deleting') ||
        !['none', 'canceled', 'incomplete_expired'].includes(doc.get('status') ?? 'none')
      )
        return null;
      const previous = doc.get('checkout');
      if (previous) {
        const old = await client.checkout.sessions.retrieve(previous);
        if (old.status === 'open') {
          if (
            old.metadata?.termsVersion === TERMS_VERSION &&
            old.metadata.plan === action &&
            old.metadata?.trial === String(!doc.get('used'))
          )
            return old.url;
          await client.checkout.sessions.expire(previous);
        } else if (
          old.status === 'complete' &&
          doc.get('status') !== 'canceled' &&
          doc.get('status') !== 'incomplete_expired'
        )
          return null;
      }
      const session = await client.checkout.sessions.create(
        {
          customer,
          mode: 'subscription',
          locale: 'cs',
          billing_address_collection: 'required',
          customer_update: { address: 'auto', name: 'auto' },
          payment_method_collection: 'always',
          allowed_payment_method_types: ['card'],
          line_items: [{ price: prices[action as keyof typeof prices], quantity: 1 }],
          metadata: { termsVersion: TERMS_VERSION, plan: action, trial: String(!doc.get('used')) },
          subscription_data: {
            metadata: { uid, termsVersion: TERMS_VERSION },
            ...(!doc.get('used') ? { trial_period_days: 14 } : {}),
          },
          success_url: origin + '/?billing=success',
          cancel_url: origin + '/',
          custom_text: {
            submit: {
              message:
                'Objednávka zavazující k platbě. Předplatné se automaticky obnovuje. Zrušit ho můžete kdykoli v nastavení účtu.',
            },
          },
        },
        { idempotencyKey: ['checkout', customer, previous || 'first', action].join('-') },
      );
      tx.set(ref, { checkout: session.id }, { merge: true });
      return session.url;
    });
    return url ? reply({ url }) : reply({}, 409);
  } catch (e) {
    return errorReply(e, 'billing');
  }
}
