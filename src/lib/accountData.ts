import 'server-only';
import {
  DocumentReference,
  FieldPath,
  FieldValue,
  GeoPoint,
  Timestamp,
  type Firestore,
} from 'firebase-admin/firestore';
import { TERMS_VERSION } from '@/lib/legal';
import { eraseProgramsOf } from '@/lib/loyalty/server/erase';
import { cleanupEmployeeDataForDeletedUser } from '@/lib/employees/server';

/*
 * Export a smazání dat účtu (GDPR čl. 15, 17, 20; Podmínky čl. 3.5 a 13).
 * - users/{uid} rekurzivně, BEZ podkolekcí `private` (šifrovaný EET certifikát a heslo),
 * - chats (userId == uid),
 * - věrnostní programy (loyaltyPrograms, ownerUid == uid) i s kartami zákazníků,
 * - legalConsents/{uid} se při smazání účtu ponechává (doklad o smlouvě, 5 let).
 */

/** Podkolekce, které se nikdy neexportují (tajné údaje EET). */
export const EXPORT_SKIP_COLLECTIONS = new Set(['private']);

/** Tajné klíče karet a webhooků (kdo je zná, může kartu použít). */
const EXPORT_SKIP_FIELDS = ['token', 'authToken', 'webhookSecret'];

/** Firestore hodnoty → JSON (Timestamp jako ISO řetězec). */
export function toJsonValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof GeoPoint) return { latitude: value.latitude, longitude: value.longitude };
  if (value instanceof DocumentReference) return value.path;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return Buffer.from(value).toString('base64');
  if (Array.isArray(value)) return value.map(toJsonValue);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = toJsonValue(v);
    return out;
  }
  return value;
}

const PAGE = 300;

/** Dokument a jeho podkolekce jako JSON, po částech (kvůli paměti u velkých účtů). */
async function* docJson(ref: DocumentReference, raw: Record<string, unknown> | undefined, skip: string[] = []): AsyncGenerator<string> {
  const data = raw && skip.length ? Object.fromEntries(Object.entries(raw).filter(([k]) => !skip.includes(k))) : raw;
  yield `{"id":${JSON.stringify(ref.id)},"fields":${JSON.stringify(toJsonValue(data ?? null))},"collections":{`;
  const cols = (await ref.listCollections()).filter((c) => !EXPORT_SKIP_COLLECTIONS.has(c.id));
  for (let ci = 0; ci < cols.length; ci++) {
    yield `${ci ? ',' : ''}${JSON.stringify(cols[ci].id)}:[`;
    let last: string | null = null;
    let first = true;
    const seen = new Set<string>();
    for (;;) {
      let q = cols[ci].orderBy(FieldPath.documentId()).limit(PAGE);
      if (last) q = q.startAfter(last);
      const snap = await q.get();
      for (const d of snap.docs) {
        seen.add(d.id);
        if (!first) yield ',';
        first = false;
        yield* docJson(d.ref, d.data(), skip);
      }
      if (snap.size < PAGE) break;
      last = snap.docs[snap.docs.length - 1].id;
    }
    // Dokumenty bez polí, které mají jen podkolekce, `get()` nevrací – doplnit přes listDocuments.
    const listed = await cols[ci].listDocuments();
    for (const ref2 of listed) {
      if (seen.has(ref2.id)) continue;
      if ((await ref2.listCollections()).length === 0) continue;
      if (!first) yield ',';
      first = false;
      yield* docJson(ref2, undefined, skip);
    }
    yield ']';
  }
  yield '}}';
}

export async function* exportAccountJson(
  db: Firestore,
  uid: string,
  account: Record<string, unknown>
): AsyncGenerator<string> {
  yield `{"format":"uctarna-export","version":1,"exportedAt":${JSON.stringify(new Date().toISOString())},`;
  yield `"note":"Export dat uživatele služby Účtárna (GDPR čl. 15 a 20). Šifrovaný certifikát EET a jeho heslo se z bezpečnostních důvodů neexportují.",`;
  yield `"account":${JSON.stringify(toJsonValue(account))},`;
  const devices = await db.collection('accountDevices').where('uid', '==', uid).get();
  const passkeys = await db.collection('accountPasskeys').where('uid', '==', uid).get();
  yield `"devices":${JSON.stringify(devices.docs.map(d => ({ label: d.data().label, signedIn: d.data().signedIn })))},`;
  yield `"passkeys":${JSON.stringify(passkeys.docs.map(d => ({ name: d.data().name, created: d.data().created, lastUsed: d.data().lastUsed ?? null })))},`;
  const consent = await db.collection('legalConsents').doc(uid).get();
  yield `"legalConsent":${JSON.stringify(toJsonValue(consent.exists ? consent.data() : null))},`;
  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();
  yield `"user":`;
  yield* docJson(userRef, userSnap.exists ? userSnap.data() : undefined);
  yield `,"chats":[`;
  const chats = await db.collection('chats').where('userId', '==', uid).get();
  yield chats.docs.map((d) => JSON.stringify({ id: d.id, ...(toJsonValue(d.data()) as object) })).join(',');
  yield '],"loyaltyPrograms":[';
  const programs = await db.collection('loyaltyPrograms').where('ownerUid', '==', uid).get();
  for (const [i, p] of programs.docs.entries()) {
    if (i) yield ',';
    yield* docJson(p.ref, p.data(), EXPORT_SKIP_FIELDS);
  }
  yield ']';
  for (const col of ['restaurantGuestOrders','restaurantQrAgreements']) {
    const rows = await db.collection(col).where('ownerUid','==',uid).get();
    if (!rows.empty) {
      yield ',"'+col+'":[';
      for (const [i,row] of rows.docs.entries()) {
        if(i) yield ',';
        yield* docJson(row.ref, row.data(), ['tokenHash','secretHash','stripeCheckoutUrl','stripeLock']);
      }
      yield ']';
    }
  }
  yield '}';
}

/** Smaže dokumenty dotazu po dávkách (smazané už další dotaz nevrátí); vrací počet. */
async function deleteByQuery(db: Firestore, query: FirebaseFirestore.Query, maxDocs = Infinity): Promise<number> {
  let deleted = 0;
  while (deleted < maxDocs) {
    const snap = await query.limit(Math.min(400, maxDocs - deleted)).get();
    if (snap.empty) break;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleted += snap.size;
  }
  return deleted;
}

/** Smaže všechny AI chaty uživatele. */
export function deleteUserChats(db: Firestore, uid: string): Promise<number> {
  return deleteByQuery(db, db.collection('chats').where('userId', '==', uid));
}

/** Smaže AI chaty bez zprávy od `cutoff` (retence 5 let od poslední zprávy). */
export function deleteChatsOlderThan(db: Firestore, cutoff: Date, maxDocs = 2000): Promise<number> {
  return deleteByQuery(db, db.collection('chats').where('updatedAt', '<', Timestamp.fromDate(cutoff)), maxDocs);
}

/**
 * Smaže všechna data účtu ve Firestore (bez Auth uživatele). Souhlas se ponechá
 * s označením smazání účtu (doklad o smlouvě, uchování 5 let).
 */
export async function deleteAccountData(db: Firestore, uid: string, reason: 'user' | 'inactivity'): Promise<void> {
  await deleteByQuery(db, db.collection('accountPasskeys').where('uid', '==', uid));
  await deleteByQuery(db, db.collection('accountDevices').where('uid', '==', uid));
  await deleteByQuery(db, db.collection('accountChallenges').where('uid', '==', uid));
  await db.collection('accountRecovery').doc(uid).delete();
  await db.collection('emailVerifications').doc(uid).delete();
  await eraseProgramsOf(uid);
  for (const col of ['restaurantGuestOrders','restaurantGuestStripeAccounts','restaurantGuestTokens']) {
    await deleteByQuery(db, db.collection(col).where('ownerUid','==',uid));
  }
  const qrConsents = await db.collection('restaurantQrAgreements').where('ownerUid','==',uid).get();
  for (const row of qrConsents.docs) await row.ref.set({deletedAt: Timestamp.now()}, {merge:true});
  await cleanupEmployeeDataForDeletedUser(db, uid);
  await db.recursiveDelete(db.collection('users').doc(uid));
  await deleteUserChats(db, uid);

  // MCP klíče: vlastní klíče zrušit, z cizích se odpojit.
  const mcpKeys = await db.collection('mcpKeys').where('uids', 'array-contains', uid).get();
  if (!mcpKeys.empty) {
    const batch = db.batch();
    const ownedKeyIds: string[] = [];
    for (const d of mcpKeys.docs) {
      if (d.data().ownerUid === uid) {
        batch.delete(d.ref);
        ownedKeyIds.push(d.id);
      } else batch.update(d.ref, { uids: FieldValue.arrayRemove(uid) });
    }
    await batch.commit();
    // OAuth tokeny konektorů navázané na zrušené klíče.
    for (const keyId of ownedKeyIds) {
      const tokens = await db.collection('oauthTokens').where('keyId', '==', keyId).get();
      if (tokens.empty) continue;
      const tb = db.batch();
      tokens.docs.forEach((t) => tb.delete(t.ref));
      await tb.commit();
    }
  }

  const pins = await db
    .collection('profitProtection')
    .where(FieldPath.documentId(), '>=', `${uid}_`)
    .where(FieldPath.documentId(), '<', `${uid}_`)
    .get();
  if (!pins.empty) {
    const batch = db.batch();
    pins.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }

  const consentRef = db.collection('legalConsents').doc(uid);
  if ((await consentRef.get()).exists) {
    await consentRef.set(
      { accountDeletedAt: Timestamp.now(), accountDeletedReason: reason, termsVersionAtDeletion: TERMS_VERSION },
      { merge: true }
    );
  }
}
