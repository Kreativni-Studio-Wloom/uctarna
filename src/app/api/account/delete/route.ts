import { cancelReminder } from '@/lib/server/trialReminder';
import { closeBilling } from '@/lib/server/stripe';
import { checkRecent } from '@/lib/accountSecurity';
import { z } from 'zod';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { errorReply, parseJson, reply } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { deleteAccountData } from '@/lib/accountData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'fra1';
export const maxDuration = 60;

/** Smazání vyžaduje čerstvé přihlášení (UI před voláním ověří heslo). */
const MAX_AUTH_AGE_SECONDS = 10 * 60;

const Body = z.object({ confirm: z.literal('SMAZAT') });

/**
 * POST /api/account/delete – smaže data účtu (users/{uid} rekurzivně, chaty, PIN ochrany zisku)
 * a uživatele ve Firebase Auth. Záznam souhlasu (legalConsents) zůstává 5 let.
 */
export async function POST(request: Request) {
  try {
    const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
    if (!token) throw new HttpError(401, 'unauthorized', 'Přihlaste se znovu');
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(token, true);
    } catch {
      throw new HttpError(401, 'unauthorized', 'Přihlaste se znovu');
    }
    await parseJson(request, Body);
    if (
      decoded.firebase.sign_in_provider !== 'password' ||
      Date.now() / 1000 - decoded.auth_time > MAX_AUTH_AGE_SECONDS
    ) {
      throw new HttpError(403, 'reauth_required', 'Z bezpečnostních důvodů zadejte znovu heslo.');
    }

    const uid = decoded.uid;
    const user = await adminAuth.getUser(uid);
    checkRecent(decoded, user);
    if (user.email) await cancelReminder(user.email);
    await closeBilling(uid);
    await deleteAccountData(adminDb, uid, 'user');
    await adminAuth.deleteUser(uid);
    await adminDb.collection('billing').doc(uid).delete();
    console.info('account/delete: účet smazán', uid);
    return reply({ ok: true });
  } catch (e) {
    return errorReply(e, 'account/delete');
  }
}
