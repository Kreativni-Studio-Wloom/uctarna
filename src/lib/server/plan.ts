import 'server-only';
import { billingPending } from '../billingPlan';
import { adminDb } from '@/lib/firebase-admin';
import { HttpError } from '@/lib/eet/db';

export const billing = (uid: string) => adminDb.collection('billing').doc(uid);

export async function requirePlan(uid: string) {
  if (billingPending) return;
  const data = (await billing(uid).get()).data();
  if (!data || !['active', 'trialing'].includes(data.status) || !(data.until?.toMillis() > Date.now()))
    throw new HttpError(402, 'subscription_required', 'Vyberte předplatné v nastavení účtu.');
}
