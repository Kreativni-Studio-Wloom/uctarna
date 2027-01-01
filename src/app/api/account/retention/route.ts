import { cleanGuestData } from '@/lib/restaurant/guestRetention';
import { sync, closeBilling } from '@/lib/server/stripe';
import { Timestamp } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { errorReply, reply, verifyCronSecret } from '@/lib/eet/http';
import { deleteAccountData, deleteChatsOlderThan } from '@/lib/accountData';
import { decideRetention, lastActivity, yearsBefore } from '@/lib/retention';
import { sendServiceEmail } from '@/lib/mailer';
import { inactivityWarningEmail } from '@/lib/legalEmails';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'fra1';
export const maxDuration = 60;

const MAX_WARNINGS = 100;
const MAX_DELETIONS = 20;

/**
 * GET /api/account/retention – denní úklid podle zásad OÚ (Vercel Cron, `Bearer CRON_SECRET`):
 * 1. účty neaktivní 5 let: e-mail 30 dní předem, pak smazání (stav v accountRetention/{uid}, jen server),
 * 2. AI chaty bez zprávy 5 let,
 * 3. záznamy souhlasu 5 let po smazání účtu,
 * 4. prošlé OAuth kódy a tokeny MCP konektorů a kódy pro připojení účtu a ověření e-mailu.
 */
export async function GET(request: Request) {
  try {
    verifyCronSecret(request);
    const now = new Date();
    const stats = { scanned: 0, warned: 0, deleted: 0, cleared: 0, skippedNoEmail: 0, chatsDeleted: 0, consentsDeleted: 0, expiredAuthDeleted: 0, errors: 0 };

    let pageToken: string | undefined;
    do {
      const page = await adminAuth.listUsers(1000, pageToken);
      pageToken = page.pageToken;
      for (const u of page.users) {
        stats.scanned++;
        const retRef = adminDb.collection('accountRetention').doc(u.uid);
        const lastActive = lastActivity(u.metadata);
        // Rychlá cesta: aktivní účty bez upozornění nečteme z Firestore.
        if (decideRetention(now, lastActive, null).kind === 'none') {
          continue;
        }
        try {
          const plan = await sync(u.uid);
          if (plan && !['none', 'canceled', 'incomplete_expired'].includes(plan.status)) {
            await retRef.delete();
            continue;
          }
          const retSnap = await retRef.get();
          const w = retSnap.exists
            ? { warnedAt: (retSnap.get('warnedAt') as Timestamp).toDate(), deleteAfter: (retSnap.get('deleteAfter') as Timestamp).toDate() }
            : null;
          const action = decideRetention(now, lastActive, w);

          if (action.kind === 'clear_warning') {
            await retRef.delete();
            stats.cleared++;
          } else if (action.kind === 'warn' && stats.warned < MAX_WARNINGS) {
            if (!u.email) {
              stats.skippedNoEmail++;
              continue;
            }
            await sendServiceEmail({ to: u.email, ...inactivityWarningEmail({ deleteOn: action.deleteAfter }) });
            await retRef.set({
              uid: u.uid,
              email: u.email,
              warnedAt: Timestamp.fromDate(now),
              deleteAfter: Timestamp.fromDate(action.deleteAfter),
              lastActiveAt: Timestamp.fromDate(lastActive),
            });
            stats.warned++;
          } else if (action.kind === 'delete' && stats.deleted < MAX_DELETIONS) {
            await closeBilling(u.uid);
            await deleteAccountData(adminDb, u.uid, 'inactivity');
            await adminAuth.deleteUser(u.uid);
            await adminDb.collection('billing').doc(u.uid).delete();
            await retRef.delete();
            stats.deleted++;
            console.info('account/retention: smazán neaktivní účet', u.uid);
          }
        } catch (e) {
          stats.errors++;
          console.error('account/retention: účet', u.uid, e instanceof Error ? e.message : e);
        }
      }
    } while (pageToken);

    const cutoff = yearsBefore(now);
    stats.chatsDeleted = await deleteChatsOlderThan(adminDb, cutoff);

    const oldConsents = await adminDb
      .collection('legalConsents')
      .where('accountDeletedAt', '<', Timestamp.fromDate(cutoff))
      .limit(400)
      .get();
    if (!oldConsents.empty) {
      const batch = adminDb.batch();
      oldConsents.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      stats.consentsDeleted = oldConsents.size;
    }

    let expiredAuth = 0;
    for (const col of ['oauthTokens', 'oauthCodes', 'mcpLinkCodes', 'emailVerifications', 'accountChallenges', 'accountDevices']) {
      const expired = await adminDb.collection(col).where('expiresAt', '<', Timestamp.fromDate(now)).limit(400).get();
      if (expired.empty) continue;
      const batch = adminDb.batch();
      expired.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      expiredAuth += expired.size;
    }
    stats.expiredAuthDeleted = expiredAuth;

    try {
      await cleanGuestData(adminDb, now, cutoff);
    } catch (error) {
      stats.errors++;
      console.error('Úklid údajů QR se nezdařil', error instanceof Error ? error.name : 'unknown');
    }
    return reply(stats);
  } catch (e) {
    return errorReply(e, 'account/retention');
  }
}
