import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';

// A pending checkout must remain reconcilable even if Stripe was unavailable for a long time.
export async function cleanGuestData(db: Firestore, now: Date, agreementCutoff: Date) {
  const cutoff = new Date(now.getTime() - 30 * 86400000).toISOString();
  for (const [collection, field, before] of [
    ['restaurantGuestRate', 'exp', now.toISOString()],
    ['restaurantGuestOrders', 'updatedAt', cutoff],
    ['restaurantGuestWebhookEvents', 'updatedAt', cutoff],
    ['restaurantGuestTokens', 'expiresAt', cutoff],
    ['restaurantGuestTokens', 'revokedAt', cutoff],
    ['restaurantQrAgreements', 'deletedAt', agreementCutoff],
  ] as const) {
    const query = db.collection(collection).where(field, '<', before).orderBy(field);
    let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    for (let i = 0; i < 20; i++) {
      const page: FirebaseFirestore.QuerySnapshot = await (cursor ? query.startAfter(cursor) : query)
        .limit(400)
        .get();
      if (page.empty) break;
      const batch = db.batch();
      for (const row of page.docs) {
        if (
          !row.get(field) ||
          row.get('status') === 'checkout_pending' ||
          row.get('stripeLock') ||
          (collection === 'restaurantGuestWebhookEvents' && row.get('status') !== 'done')
        )
          continue;
        batch.delete(row.ref, { lastUpdateTime: row.updateTime });
      }
      await batch.commit();
      if (page.size < 400) break;
      cursor = page.docs[page.size - 1];
    }
  }
}
