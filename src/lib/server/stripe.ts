import 'server-only';
import Stripe from 'stripe';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { billing } from './plan';

import { productionBilling, billingPending } from '../billingPlan';

export const prices = productionBilling ? {
  month: 'price_1UsPwU0Ihf5n1nwAxJSdywUW', year: 'price_1UsPwg0Ihf5n1nwAh2Njm3za',
} : { month: 'price_1UsN5k1mJZt5aFUGFrXONuFu', year: 'price_1UsN5m1mJZt5aFUGXE8f04ka' };
export function sandboxConfigured() {
  return Boolean(process.env.FIRESTORE_EMULATOR_HOST) ||
    (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'uctarna-sandbox-7f29' &&
      JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY || '{}').project_id === 'uctarna-sandbox-7f29' &&
      process.env.STRIPE_APP_URL === 'https://uctarna-sandbox-7f29.vercel.app');
}
export function billingConfigured() {
  if (!productionBilling) return sandboxConfigured();
  return !billingPending && process.env.NEXT_PUBLIC_BILLING_MODE === 'live' &&
    process.env.VERCEL_ENV === 'production' && process.env.STRIPE_APP_URL === 'https://app.uctarna.eu' &&
    !!process.env.STRIPE_WEBHOOK_SECRET && !!process.env.STRIPE_SECRET_KEY?.startsWith('sk_live_');
}
export function stripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key?.startsWith(productionBilling ? 'sk_live_' : 'sk_test_') || (productionBilling && !billingConfigured())) throw Error('Stripe unavailable');
  return new Stripe(key, { timeout: 8000, maxNetworkRetries: 1 });
}

// Re-read Stripe under the account lock so replayed or reordered events cannot restore access.
export async function sync(uid: string) {
  const ref = billing(uid);
  return adminDb.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data();
    const customer = data?.customer as string | undefined;
    if (!customer) return null;
    const subs = await stripe().subscriptions.list({ customer, status: 'all', limit: 100 });
    const valid = subs.data.filter(
      (s) =>
        s.livemode === productionBilling &&
        s.metadata.uid === uid &&
        s.items.data.length === 1 &&
        Object.values(prices).includes(s.items.data[0].price.id),
    );
    const sub =
      valid.find((s) => ['active', 'trialing'].includes(s.status)) ??
      valid.find((s) => !['canceled', 'incomplete_expired'].includes(s.status)) ??
      valid[0];
    const item = sub?.items.data[0];
    const end = Math.min(
      item?.current_period_end || 0,
      sub?.cancel_at ?? Infinity,
      sub?.status === 'trialing' ? (sub.trial_end ?? 0) : Infinity,
    );
    const state = {
      status: sub?.status ?? 'none',
      until: Timestamp.fromMillis(end * 1000),
      canceling: Boolean(sub?.cancel_at_period_end || sub?.cancel_at),
      yearly: item?.price.id === prices.year,
      used: Boolean(data?.used || valid.some((s) => s.trial_start || s.status === 'active')),
    };
    tx.set(ref, state, { merge: true });
    return { ...state, until: end * 1000 };
  });
}

// Prevent new checkout before deleting account data. A failed Stripe call must stop deletion.
export async function closeBilling(uid: string) {
  const ref = billing(uid);
  const data = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    tx.set(ref, { deleting: true }, { merge: true });
    return snap.data();
  });
  if (!data?.customer) return;
  const client = stripe();
  if (data.checkout) {
    const session = await client.checkout.sessions.retrieve(data.checkout);
    if (session.status === 'open') await client.checkout.sessions.expire(session.id);
  }
  for await (const sub of client.subscriptions.list({ customer: data.customer, status: 'all' })) {
    if (sub.metadata.uid === uid && !['canceled', 'incomplete_expired'].includes(sub.status))
      await client.subscriptions.cancel(sub.id);
  }
  await ref.set({ deleting: true });
}
