import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb, adminAuth } from '@/lib/firebase-admin';
import { sendServiceEmail } from '@/lib/mailer';
import { day, reminderConsent, reminderMessage } from '@/lib/trialReminder';
import { billing } from './plan';
import { sync } from './stripe';

const queue = () => adminDb.collection('trialReminders');
const addressRef = (email: string) => queue().doc(createHash('sha256').update(email.trim().toLowerCase()).digest('hex'));
const base = () => process.env.STRIPE_APP_URL || 'https://app.uctarna.eu';
const clear = { email: FieldValue.delete(), due: FieldValue.delete() };

export async function requestReminder(email: string) {
  const ref = addressRef(email);
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  const created = await adminDb.runTransaction(async tx => {
    if ((await tx.get(ref)).exists) return false;
    tx.create(ref, { email, token, consent: reminderConsent, requested: now, expires: now + 3 * day });
    return true;
  });
  if (!created) return;
  const url = base() + '/api/account/reminder/manage?confirm=' + token;
  const stop = base() + '/api/account/reminder/manage?stop=' + token;
  const message = 'Potvrďte prosím, že si přejete jednu e-mailovou připomínku nedokončené aktivace Účtárny. Pokud jste o ni nežádali, zprávu ignorujte. Bez potvrzení připomínku nepošleme.';
  try {
    await sendServiceEmail({
      to: email, subject: 'Účtárna • Potvrzení žádosti o připomínku',
      text: message + '\n\nPotvrdit žádost ' + url + '\nZrušit žádost ' + stop,
      html: `<p>${message}</p><p><a href="${url}">Potvrdit žádost</a> · <a href="${stop}">Zrušit žádost</a></p>`,
    });
  } catch (error) {
    await adminDb.runTransaction(async tx => {
      const row = (await tx.get(ref)).data();
      if (row?.token === token && !row.confirmed && !row.revoked) tx.delete(ref);
    });
    throw error;
  }
}

export async function manageReminder(token: string, stop: boolean) {
  const match = (await queue().where('token', '==', token).limit(1).get()).docs[0];
  if (!match) return false;
  return adminDb.runTransaction(async tx => {
    const row = (await tx.get(match.ref)).data();
    const now = Date.now();
    if (!row || row.token !== token) return false;
    if (stop) {
      tx.update(match.ref, { ...clear, revoked: now, expires: now + 365 * day });
      return true;
    }
    if (!row.email || row.revoked || row.expires <= now) return false;
    if (!row.confirmed) tx.update(match.ref, { confirmed: now, due: now + day, expires: now + 7 * day });
    return true;
  });
}

export async function cancelReminder(email: string) {
  const ref = addressRef(email);
  await adminDb.runTransaction(async tx => {
    if ((await tx.get(ref)).exists) tx.update(ref, { ...clear, revoked: Date.now() });
  });
}

export async function eligibility(email: string) {
  const user = await adminAuth.getUserByEmail(email).catch(error => {
    if (error.code === 'auth/user-not-found') return null;
    throw error;
  });
  if (!user) return 'register';
  if (user.disabled) return 'skip';
  const saved = (await billing(user.uid).get()).data();
  if (saved?.used || ['active', 'trialing'].includes(saved?.status)) return 'skip';
  const plan = await sync(user.uid);
  if (plan?.used || (plan && !['none', 'incomplete', 'incomplete_expired'].includes(plan.status))) return 'skip';
  return 'login';
}

export async function runReminders() {
  const now = Date.now();
  const expired = await queue().where('expires', '<=', now).limit(200).get();
  const batch = adminDb.batch();
  for (const doc of expired.docs) batch.delete(doc.ref, { lastUpdateTime: doc.updateTime });
  if (expired.size) await batch.commit();
  const due = await queue().where('due', '<=', now).limit(30).get();
  let sent = 0, errors = 0;
  for (const doc of due.docs) {
    const row = doc.data();
    if (!row.confirmed || row.revoked || !row.email || row.expires <= now) continue;
    try {
      const action = await eligibility(row.email);
      // A concurrent cron or withdrawal changes updateTime and invalidates this claim.
      await doc.ref.update({ ...clear, processed: now, expires: now + 365 * day }, { lastUpdateTime: doc.updateTime });
      if (action === 'skip') continue;
      await sendServiceEmail({ to: row.email, ...reminderMessage(base(), row.token, action === 'login') });
      await doc.ref.update({ sent: Date.now() });
      sent++;
    } catch {
      errors++;
    }
  }
  return { sent, errors };
}
