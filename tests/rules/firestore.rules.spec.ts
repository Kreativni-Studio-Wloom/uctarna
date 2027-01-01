// Testy firestore.rules (EET 2.0, fáze E). Potřebují Firestore emulator (Java):
//   npm run test:rules
// Běžné `npm test` je nespouští (soubor *.spec.ts, vlastní vitest.rules.config.ts).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { withOfflineEet } from '@/lib/checkoutSale';
import { duplicateSaleData, duplicateStoreData } from '@/lib/storeDuplicate';

const UID = 'alice';
const STORE = 'store1';
const STORE_PATH = `users/${UID}/stores/${STORE}`;
const salePath = (id: string) => `${STORE_PATH}/sales/${id}`;

let env: RulesTestEnvironment;

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-uctarna-rules',
    firestore: { rules: readFileSync(path.resolve(__dirname, '../../firestore.rules'), 'utf8'), host, port: Number(port) },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), 'billing/alice'), {status:'trialing', until:Timestamp.fromMillis(Date.now()+86400000)});
  });
});

const alice = (): Firestore => env.authenticatedContext(UID, { email_verified: true }).firestore() as unknown as Firestore;
/** Tentýž účet, dokud nepotvrdí e-mail. */
const aliceUnverified = (): Firestore => env.authenticatedContext(UID, { email_verified: false }).firestore() as unknown as Firestore;
const bob = (): Firestore => env.authenticatedContext('bob').firestore() as unknown as Firestore;
const anon = (): Firestore => env.unauthenticatedContext().firestore() as unknown as Firestore;

/** Zápis „jako server“ (Admin SDK obchází pravidla). */
async function seed(p: string, data: Record<string, unknown>) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore() as unknown as Firestore, p), data);
  });
}

const legacySale = () => ({
  items: [{ productId: 'p1', productName: 'Káva', quantity: 1, price: 50 }],
  totalAmount: 50,
  paymentMethod: 'card',
  currency: 'CZK',
  documentId: 'ABCDEFGHIJ',
  storeId: STORE,
  userId: UID,
  isRefund: false,
  served: false,
  createdAt: Timestamp.now(),
});

const serverEetSale = () => ({
  ...legacySale(),
  paymentMethod: 'cash',
  receiptNo: '2026-000001',
  eet: { status: 'sent', env: 'playground', saleAt: '2026-10-17T10:00:00.000Z', pok: 'POK', attempts: [] },
});

const offlineSale = (exemptReason?: string) => withOfflineEet(legacySale(), new Date(), exemptReason);

describe('counters a private: klient nečte ani nezapisuje', () => {
  for (const sub of ['counters/receipts', 'private/eet']) {
    it(sub, async () => {
      await seed(`${STORE_PATH}/${sub}`, { last: 1 });
      await assertFails(getDoc(doc(alice(), `${STORE_PATH}/${sub}`)));
      await assertFails(setDoc(doc(alice(), `${STORE_PATH}/${sub}`), { last: 2 }));
      await assertFails(deleteDoc(doc(alice(), `${STORE_PATH}/${sub}`)));
      await assertFails(getDoc(doc(anon(), `${STORE_PATH}/${sub}`)));
    });
  }
});

describe('sales: založení', () => {
  it('dnešní doklad bez EET polí (prodejna bez EET) projde', async () => {
    await assertSucceeds(setDoc(doc(alice(), salePath('s1')), legacySale()));
    await assertSucceeds(setDoc(doc(alice(), salePath('s2')), { ...legacySale(), isTest: true, createdAt: serverTimestamp() }));
  });

  it('klient nesmí založit doklad s receiptNo nebo eet ze serveru', async () => {
    await assertFails(setDoc(doc(alice(), salePath('s1')), { ...legacySale(), receiptNo: '2026-000001' }));
    await assertFails(setDoc(doc(alice(), salePath('s1')), serverEetSale()));
    await assertFails(setDoc(doc(alice(), salePath('s1')), { ...legacySale(), eet: { status: 'test' } }));
    await assertFails(setDoc(doc(alice(), salePath('s1')), { ...legacySale(), pendingNumber: true }));
  });

  it('offline záloha (withOfflineEet) projde, i s exemptReason a přes setDoc merge', async () => {
    await assertSucceeds(setDoc(doc(alice(), salePath('o1')), offlineSale()));
    await assertSucceeds(setDoc(doc(alice(), salePath('o2')), offlineSale('Platba převodem'), { merge: true }));
    await assertSucceeds(setDoc(doc(alice(), salePath('o3')), { ...offlineSale(), isTest: true }));
  });

  it('offline záloha jiného tvaru neprojde', async () => {
    const o = offlineSale();
    await assertFails(setDoc(doc(alice(), salePath('x1')), offlineSale('x'.repeat(201))));
    await assertFails(setDoc(doc(alice(), salePath('x2')), { ...o, eet: { ...o.eet, status: 'sent' } }));
    await assertFails(setDoc(doc(alice(), salePath('x3')), { ...o, eet: { ...o.eet, pok: 'P' } }));
    await assertFails(setDoc(doc(alice(), salePath('x4')), { ...o, receiptNo: '2026-000009' }));
    await assertFails(setDoc(doc(alice(), salePath('x5')), { ...o, pendingNumber: false }));
    await assertFails(setDoc(doc(alice(), salePath('x6')), { ...o, eet: { ...o.eet, nextRetryAt: 'zítra' } }));
    await assertFails(setDoc(doc(alice(), salePath('x7')), { ...o, eet: { status: 'queued', saleAt: 'x' } }));
  });

  it('nepřihlášený ani cizí uživatel doklad nezaloží (stará výjimka pro kartu odstraněna)', async () => {
    await assertFails(setDoc(doc(anon(), salePath('s1')), legacySale()));
    await assertFails(setDoc(doc(anon(), salePath('s2')), offlineSale()));
    await assertFails(setDoc(doc(bob(), salePath('s3')), legacySale()));
  });
});

describe('sales: úpravy', () => {
  beforeEach(async () => {
    await seed(salePath('legacy'), legacySale());
    await seed(salePath('eet'), serverEetSale());
    await seed(salePath('offline'), offlineSale());
  });

  it('běžné úpravy (served, prepared, items) projdou i u EET dokladu', async () => {
    await assertSucceeds(updateDoc(doc(alice(), salePath('legacy')), { served: true, servedAt: new Date() }));
    await assertSucceeds(updateDoc(doc(alice(), salePath('eet')), { prepared: true, preparedAt: new Date() }));
    await assertSucceeds(updateDoc(doc(alice(), salePath('eet')), { items: [{ productId: 'p1', quantity: 1, price: 50, cost: 10 }] }));
    await assertSucceeds(updateDoc(doc(alice(), salePath('offline')), { served: true }));
  });

  it('receiptNo, eet, pendingNumber, storno a stornoOf klient nemění', async () => {
    await assertFails(updateDoc(doc(alice(), salePath('eet')), { receiptNo: '2026-000002' }));
    await assertFails(updateDoc(doc(alice(), salePath('eet')), { receiptNo: deleteField() }));
    await assertFails(updateDoc(doc(alice(), salePath('eet')), { 'eet.status': 'queued' }));
    await assertFails(updateDoc(doc(alice(), salePath('eet')), { eet: deleteField() }));
    await assertFails(updateDoc(doc(alice(), salePath('legacy')), { eet: { status: 'sent' } }));
    await assertFails(updateDoc(doc(alice(), salePath('legacy')), { receiptNo: '2026-000003' }));
    await assertFails(updateDoc(doc(alice(), salePath('eet')), { storno: { saleId: 'x' } }));
    await assertFails(updateDoc(doc(alice(), salePath('legacy')), { stornoOf: 'x' }));
    await assertFails(updateDoc(doc(alice(), salePath('offline')), { pendingNumber: deleteField() }));
  });

  it('doklad s EET identitou nejde přeznačit na testovací; dnešní doklad ano', async () => {
    await assertFails(updateDoc(doc(alice(), salePath('eet')), { isTest: true }));
    await assertFails(updateDoc(doc(alice(), salePath('offline')), { isTest: true }));
    await assertSucceeds(updateDoc(doc(alice(), salePath('legacy')), { isTest: true }));
  });

  it('offline záloha přes doklad, který už uložil server (ztracená odpověď), neprojde', async () => {
    await assertFails(setDoc(doc(alice(), salePath('eet')), offlineSale(), { merge: true }));
    await assertFails(setDoc(doc(alice(), salePath('legacy')), offlineSale(), { merge: true }));
  });

  it('opakovaná offline záloha přes offline zálohu projde', async () => {
    await assertSucceeds(setDoc(doc(alice(), salePath('offline')), offlineSale(), { merge: true }));
    await assertSucceeds(setDoc(doc(alice(), salePath('offline')), offlineSale('Platba převodem'), { merge: true }));
  });

  it('nepřihlášený nic neupraví', async () => {
    await assertFails(updateDoc(doc(anon(), salePath('legacy')), { served: true }));
  });
});

describe('sales: mazání', () => {
  it('doklad bez receiptNo a eet se maže jako dřív', async () => {
    await seed(salePath('legacy'), legacySale());
    await assertSucceeds(deleteDoc(doc(alice(), salePath('legacy'))));
  });

  it('doklad s receiptNo nebo eet nejde smazat (i offline záloha, i stornovaný)', async () => {
    await seed(salePath('eet'), serverEetSale());
    await seed(salePath('noOnly'), { ...legacySale(), receiptNo: '2026-000005' });
    await seed(salePath('offline'), offlineSale());
    await seed(salePath('storno'), { ...serverEetSale(), stornoOf: 'eet' });
    for (const id of ['eet', 'noOnly', 'offline', 'storno']) await assertFails(deleteDoc(doc(alice(), salePath(id))));
  });

  it('testovací doklad s číslem a eet.status test jde smazat', async () => {
    await seed(salePath('test'), { ...legacySale(), isTest: true, receiptNo: '2026-000006', eet: { status: 'test' } });
    await assertSucceeds(deleteDoc(doc(alice(), salePath('test'))));
  });

  it('nepřihlášený ani cizí nemaže', async () => {
    await seed(salePath('legacy'), legacySale());
    await assertFails(deleteDoc(doc(anon(), salePath('legacy'))));
    await assertFails(deleteDoc(doc(bob(), salePath('legacy'))));
  });
});

describe('prodejna: eet.certificate jen server', () => {
  const cert = { subjectEic: 'CZ00000019', serial: '1', validFrom: Timestamp.now(), validTo: Timestamp.now(), env: 'playground' };

  it('nastavení EET (tečkové cesty) a vypínač projdou, certifikát zůstane', async () => {
    await seed(STORE_PATH, { name: 'A', eet: { enabled: false, certificate: cert } });
    await assertSucceeds(updateDoc(doc(alice(), STORE_PATH), { 'eet.enabled': true, 'eet.eic': 'CZ00000019', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(alice(), STORE_PATH), { name: 'B', isActive: false }));
  });

  it('prodejna bez EET: běžné úpravy a zapnutí jako dřív', async () => {
    await seed(STORE_PATH, { name: 'A' });
    await assertSucceeds(updateDoc(doc(alice(), STORE_PATH), { testMode: true }));
    await assertSucceeds(updateDoc(doc(alice(), STORE_PATH), { 'eet.enabled': true }));
  });

  it('klient certifikát nezapíše, nezmění ani nesmaže', async () => {
    await seed(STORE_PATH, { name: 'A', eet: { enabled: true, certificate: cert } });
    await assertFails(updateDoc(doc(alice(), STORE_PATH), { 'eet.certificate.serial': '2' }));
    await assertFails(updateDoc(doc(alice(), STORE_PATH), { 'eet.certificate': deleteField() }));
    await assertFails(updateDoc(doc(alice(), STORE_PATH), { eet: { enabled: false } }));
    await assertFails(setDoc(doc(alice(), `users/${UID}/stores/new`), { name: 'N', eet: { certificate: cert } }));
    await assertSucceeds(setDoc(doc(alice(), `users/${UID}/stores/new2`), { name: 'N', eet: { enabled: false } }));
  });
});

describe('potvrzení e-mailu', () => {
  it('bez potvrzení nejde založit prodejna, stávající funguje dál; kódy klient nevidí', async () => {
    await assertFails(setDoc(doc(aliceUnverified(), `users/${UID}/stores/new`), { name: 'N' }));
    await seed(STORE_PATH, { name: 'A' });
    await assertSucceeds(updateDoc(doc(aliceUnverified(), STORE_PATH), { name: 'B' }));
    await assertSucceeds(setDoc(doc(alice(), `users/${UID}/stores/new`), { name: 'N' }));
    await seed(`emailVerifications/${UID}`, { codeHash: 'x' });
    await assertFails(getDoc(doc(alice(), `emailVerifications/${UID}`)));
    await assertFails(setDoc(doc(alice(), `emailVerifications/${UID}`), { codeHash: 'y' }));
  });
});

describe('produkty', () => {
  it('soldCount mění jen vlastník (výjimka pro nepřihlášené odstraněna)', async () => {
    await seed(`${STORE_PATH}/products/p1`, { name: 'Káva', soldCount: 1 });
    await assertFails(updateDoc(doc(anon(), `${STORE_PATH}/products/p1`), { soldCount: 2, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(alice(), `${STORE_PATH}/products/p1`), { soldCount: 2, updatedAt: serverTimestamp() }));
  });
});

describe('Duplikovat prodejnu', () => {
  it('kopie přes duplicateStoreData / duplicateSaleData projde; syrová kopie EET dokladu ne', async () => {
    const storeData = { name: 'A', eet: { enabled: true, unitId: 1, certificate: { serial: '1' } } };
    const ctx = { sourceStoreId: STORE, newStoreId: 'copy', userId: UID, productIdMap: new Map(), saleIdMap: new Map([['eet', 'n1']]) };
    const db = alice();
    const batch = writeBatch(db);
    batch.set(doc(db, `users/${UID}/stores/copy`), { ...duplicateStoreData(storeData), name: 'A 2' });
    batch.set(doc(db, `users/${UID}/stores/copy/sales/n1`), duplicateSaleData(serverEetSale(), { ...ctx, sourceSaleId: 'eet' }));
    batch.set(doc(db, `users/${UID}/stores/copy/sales/n2`), duplicateSaleData(offlineSale(), { ...ctx, sourceSaleId: 'o' }));
    batch.set(doc(db, `users/${UID}/stores/copy/sales/n3`), duplicateSaleData(legacySale(), { ...ctx, sourceSaleId: 'l' }));
    await assertSucceeds(batch.commit());
    await assertFails(setDoc(doc(db, `users/${UID}/stores/copy/sales/n4`), { ...serverEetSale(), storeId: 'copy' }));
  });
});

describe('legalConsents', () => {
  const consent = () => ({ uid: UID, termsVersion: '1.0', ico: '23007966', acceptedAt: Timestamp.now(), history: [] });

  it('vlastník souhlas jen čte; zápis a mazání z klienta neprojde nikomu', async () => {
    await seed(`legalConsents/${UID}`, consent());
    await assertSucceeds(getDoc(doc(alice(), `legalConsents/${UID}`)));
    await assertFails(getDoc(doc(bob(), `legalConsents/${UID}`)));
    await assertFails(getDoc(doc(anon(), `legalConsents/${UID}`)));
    await assertFails(updateDoc(doc(alice(), `legalConsents/${UID}`), { termsVersion: '9.9' }));
    await assertFails(deleteDoc(doc(alice(), `legalConsents/${UID}`)));
    await assertFails(setDoc(doc(bob(), 'legalConsents/bob'), { ...consent(), uid: 'bob' }));
  });
});

describe('mcpKeys', () => {
  const key = () => ({ ownerUid: UID, name: 'Claude', hint: 'uct_mcp_abcd…wxyz', uids: [UID], createdAt: Timestamp.now(), lastUsedAt: null });
  const KEY_PATH = `mcpKeys/${'a'.repeat(64)}`;

  it('klient klíče nečte, nezakládá, nemění ani nemaže – ani vlastník', async () => {
    await seed(KEY_PATH, key());
    await assertFails(getDoc(doc(alice(), KEY_PATH)));
    await assertFails(getDoc(doc(bob(), KEY_PATH)));
    await assertFails(getDoc(doc(anon(), KEY_PATH)));
    // Připsání cizího účtu do uids by klíči dalo přístup k jeho datům.
    await assertFails(updateDoc(doc(alice(), KEY_PATH), { uids: [UID, 'bob'] }));
    await assertFails(updateDoc(doc(bob(), KEY_PATH), { uids: [UID, 'bob'] }));
    await assertFails(deleteDoc(doc(alice(), KEY_PATH)));
    await assertFails(setDoc(doc(bob(), `mcpKeys/${'b'.repeat(64)}`), { ...key(), ownerUid: 'bob', uids: ['bob', UID] }));
  });
});

describe('věrnostní karty', () => {
  const link = { programId: 'p1', enabled: true, name: 'Karta', lateAttachHours: 24 };

  it('kolekce programu, zákazníků a kódů klient nečte ani nezapisuje, ani majitel', async () => {
    for (const p of ['loyaltyPrograms/p1', 'loyaltyPrograms/p1/loyaltyCards/c1', 'loyaltyPrograms/p1/loyaltyTx/t1', 'loyaltySlugs/kavarna', 'loyaltyCodes/x', 'loyaltyCustomers/z1', 'loyaltyEmails/e', 'loyaltySessions/s', 'loyaltyConsents/k', 'loyaltyOtps/o', 'loyaltyClaims/l', 'loyaltyAssets/a', 'loyaltyConfig/keys']) {
      await seed(p, { ownerUid: UID });
      for (const db of [alice(), bob(), anon()]) {
        await assertFails(getDoc(doc(db, p)));
        await assertFails(setDoc(doc(db, p), { ownerUid: UID }));
      }
    }
  });

  it('vazbu prodejny na program klient nezaloží, nezmění ani nesmaže; ostatní nastavení ano', async () => {
    await seed(STORE_PATH, { name: 'A', loyalty: link });
    await assertSucceeds(updateDoc(doc(alice(), STORE_PATH), { name: 'B' }));
    await assertFails(updateDoc(doc(alice(), STORE_PATH), { 'loyalty.programId': 'cizi' }));
    await assertFails(updateDoc(doc(alice(), STORE_PATH), { loyalty: deleteField() }));
    await assertFails(setDoc(doc(alice(), `users/${UID}/stores/n1`), { name: 'N', loyalty: link }));
    await assertSucceeds(setDoc(doc(alice(), `users/${UID}/stores/n2`), duplicateStoreData({ name: 'N', loyalty: link })));
  });

  it('pokladna zapíše prodej s kartou i frontu v jedné dávce, cizí účet ne', async () => {
    await seed(STORE_PATH, { name: 'A', loyalty: link });
    const write = (db: Firestore) => {
      const b = writeBatch(db);
      b.set(doc(db, salePath('v1')), { items: [], totalAmount: 0, loyalty: { programId: 'p1', cardId: 'c1' } });
      b.set(doc(db, `${STORE_PATH}/state/loyalty/loyaltyOutbox/v1`), { op: 'settle', saleId: 'v1' });
      return b.commit();
    };
    await assertFails(write(bob()));
    await assertSucceeds(write(alice()));
  });
});

it('odmítne podvržené předplatné i prodej po expiraci', async () => {
  const db = env.authenticatedContext(UID).firestore();
  await assertFails(setDoc(doc(db,'billing/alice'),{status:'active',until:Timestamp.fromMillis(Date.now()+86400000)}));
  await env.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(),'billing/alice'),{status:'active',until:Timestamp.fromMillis(1)});
  });
  await assertFails(setDoc(doc(db,salePath('expired')),{total:123}));
  await assertFails(getDoc(doc(db,STORE_PATH)));
});

it('zaměstnanec nemůže měnit vlastní práva ani obcházet plán, slevy a vratky', async () => {
  const db = env.authenticatedContext('staff').firestore();
  const member = STORE_PATH + '/members/staff';
  await env.withSecurityRulesDisabled(async ctx => {
    const admin = ctx.firestore(); await setDoc(doc(admin,STORE_PATH), {isActive:true});
    await setDoc(doc(admin,member),{status:'active',permissions:{posSell:true}});
  });
  await assertSucceeds(getDoc(doc(db,STORE_PATH)));
  await assertFails(updateDoc(doc(db,member),{'permissions.catalogManage':true}));
  await assertFails(setDoc(doc(db,STORE_PATH+'/products/p'),{price:1}));
  await assertFails(setDoc(doc(db,salePath('discount')),{discountAmount:10}));
  await assertFails(setDoc(doc(db,salePath('refund')),{totalAmount:-1,isRefund:false}));
  await assertSucceeds(setDoc(doc(db,salePath('normal')),{totalAmount:10,createdByUid:'staff'}));
  await env.withSecurityRulesDisabled(async ctx => {
    await updateDoc(doc(ctx.firestore(),'billing/alice'),{status:'canceled'});
  });
  await assertFails(getDoc(doc(db,STORE_PATH)));
  await assertFails(setDoc(doc(db,salePath('blocked')),{totalAmount:10}));
});

describe('zaměstnanci prodejny: předvolby, pozvánky, odebrání a izolace prodejen', () => {
  const memberContext = (uid: string): Firestore =>
    env.authenticatedContext(uid, { email_verified: true }).firestore() as unknown as Firestore;

  const seedStoreWithMember = async (
    uid: string,
    permissions: Record<string, boolean>,
    status: 'active' | 'revoked' = 'active'
  ) => {
    await seed(STORE_PATH, { name: 'Kavárna', type: 'bistro', isActive: true, eet: { enabled: false } });
    await seed(`users/${UID}/stores/store2`, { name: 'Druhá prodejna', type: 'prodejna', isActive: true });
    await seed(`${STORE_PATH}/products/p1`, { name: 'Káva', price: 60, cost: 15, soldCount: 5 });
    await seed(salePath('existingSale'), { ...legacySale(), createdByUid: UID });
    await seed(`${STORE_PATH}/reports/r1`, { totalSales: 100 });
    await seed(`${STORE_PATH}/members/${uid}`, {
      uid,
      ownerUid: UID,
      storeId: STORE,
      email: `${uid}@example.com`,
      status,
      permissions,
    });
    await seed(`users/${uid}/storeMemberships/${UID}_${STORE}`, {
      ownerUid: UID,
      storeId: STORE,
      storeName: 'Kavárna',
      status,
      permissions,
    });
  };

  it('storeInvites a zápis do members/storeMemberships jsou pro klienty zcela zavřené', async () => {
    await seed('storeInvites/hash123', { ownerUid: UID, storeId: STORE, email: 'emp@example.com', status: 'pending' });
    await seedStoreWithMember('emp', { posSell: true });

    await assertFails(getDoc(doc(alice(), 'storeInvites/hash123')));
    await assertFails(setDoc(doc(alice(), 'storeInvites/hash999'), { ownerUid: UID }));
    await assertFails(getDoc(doc(memberContext('emp'), 'storeInvites/hash123')));
    await assertFails(getDoc(doc(anon(), 'storeInvites/hash123')));

    // Ani majitel ani zaměstnanec nezapisuje members / storeMemberships z klienta
    await assertFails(setDoc(doc(alice(), `${STORE_PATH}/members/emp2`), { status: 'active', permissions: { posSell: true } }));
    await assertFails(updateDoc(doc(memberContext('emp'), `${STORE_PATH}/members/emp`), { 'permissions.settingsManage': true }));
    await assertFails(setDoc(doc(memberContext('emp'), `users/emp/storeMemberships/${UID}_store2`), { status: 'active' }));

    // Zaměstnanec smí číst svůj vlastní member dokument a vlastní storeMemberships
    await assertSucceeds(getDoc(doc(memberContext('emp'), `${STORE_PATH}/members/emp`)));
    await assertSucceeds(getDoc(doc(memberContext('emp'), `users/emp/storeMemberships/${UID}_${STORE}`)));
    // Cizí member záznam nepřečte
    await assertFails(getDoc(doc(memberContext('bob'), `${STORE_PATH}/members/emp`)));
  });

  it('brigádník (temp): bez reportsProfit nesmí číst/upravovat produkty ani prodeje přímo, smí offline založit prodej', async () => {
    await seedStoreWithMember('temp1', {
      posSell: true,
      posDiscount: false,
      posRefund: false,
      dispatchManage: true,
      receiptsView: false,
      catalogView: true,
      catalogManage: false,
      catalogDelete: false,
      reportsView: false,
      reportsClose: false,
      reportsProfit: false,
      aiUse: false,
      loyaltyManage: false,
      settingsManage: false,
    });
    const db = memberContext('temp1');

    await assertSucceeds(getDoc(doc(db, STORE_PATH)));
    // Přímé čtení ani úprava products/sales (vč. update-oracle) bez reportsProfit neprojdou
    await assertFails(getDoc(doc(db, `${STORE_PATH}/products/p1`)));
    await assertFails(updateDoc(doc(db, `${STORE_PATH}/products/p1`), { soldCount: 6, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db, `${STORE_PATH}/products/p1`), { cost: 15 }));
    await assertFails(updateDoc(doc(db, `${STORE_PATH}/products/p1`), { price: 1 }));
    await assertFails(deleteDoc(doc(db, `${STORE_PATH}/products/p1`)));

    // Nový prodej (např. offline záloha) bez slev a vratek projde (create nemá přístup k existujícím cost)
    await assertSucceeds(setDoc(doc(db, salePath('sTemp')), { ...legacySale(), createdByUid: 'temp1' }));
    const pending = { ...legacySale(), createdByUid: 'temp1', catalogSyncPending: true };
    await assertSucceeds(setDoc(doc(db, salePath(pending.documentId)), pending));
    await assertFails(setDoc(doc(db, salePath(pending.documentId)), pending));
    await assertFails(setDoc(doc(db, salePath('wrongId')), pending));
    await assertFails(setDoc(doc(db, salePath('forged')), { ...pending, documentId: 'forged', createdByUid: UID }));
    await assertFails(setDoc(doc(db, salePath('sDisc')), { ...legacySale(), discountAmount: 10 }));
    await assertFails(setDoc(doc(db, salePath('sRef')), { ...legacySale(), isRefund: true, totalAmount: -50 }));

    // Přímé čtení ani úprava (výdej / oracle) dokladů neprojdou bez reportsProfit
    await assertFails(getDoc(doc(db, salePath('existingSale'))));
    await assertFails(getDoc(doc(db, salePath('sTemp'))));
    await assertFails(updateDoc(doc(db, salePath('existingSale')), { prepared: true, served: true }));
    await assertFails(updateDoc(doc(db, salePath('existingSale')), { totalAmount: 1 }));
    await assertFails(deleteDoc(doc(db, salePath('existingSale'))));
    await assertFails(getDoc(doc(db, `${STORE_PATH}/reports/r1`)));
    await assertFails(updateDoc(doc(db, STORE_PATH), { name: 'Hacked' }));

    // Sdílený košík a odložené nákupy zůstávají dostupné pro pokladnu
    await assertSucceeds(setDoc(doc(db, `${STORE_PATH}/state/cart`), { items: [{ productId: 'p1', productName: 'Káva', price: 60, quantity: 1 }] }));
    await assertSucceeds(getDoc(doc(db, `${STORE_PATH}/state/cart`)));
  });

  it('izolace nákupních cen: ani zaměstnanec s catalogManage, receiptsView, reportsView a posRefund bez reportsProfit nečte raw data z Firestore', async () => {
    await seedStoreWithMember('noprofit1', {
      posSell: true,
      posDiscount: true,
      posRefund: true,
      dispatchManage: true,
      receiptsView: true,
      catalogView: true,
      catalogManage: true,
      catalogDelete: true,
      reportsView: true,
      reportsClose: true,
      reportsProfit: false,
      aiUse: true,
      loyaltyManage: false,
      settingsManage: false,
    });
    await seed(salePath('ownSale'), {
      ...legacySale(),
      items: [{ productId: 'p1', productName: 'Káva', quantity: 1, price: 60, cost: 15 }],
      createdByUid: 'noprofit1',
    });
    const db = memberContext('noprofit1');

    // Přímé čtení produktů, prodejů i reportů je zablokované (vše přes redigované API)
    await assertFails(getDoc(doc(db, `${STORE_PATH}/products/p1`)));
    await assertFails(getDoc(doc(db, salePath('existingSale'))));
    await assertFails(getDoc(doc(db, salePath('ownSale'))));
    await assertFails(getDoc(doc(db, `${STORE_PATH}/reports/r1`)));

    // Zablokované jsou i přímé zápisy/úpravy, které by mohly přepsat nebo hádat `cost`
    await assertFails(setDoc(doc(db, `${STORE_PATH}/products/pNew`), { name: 'Čaj', price: 40 }));
    await assertFails(updateDoc(doc(db, `${STORE_PATH}/products/p1`), { cost: 15 }));
    await assertFails(updateDoc(doc(db, `${STORE_PATH}/products/p1`), { soldCount: 6, cost: 15 }));
    await assertFails(updateDoc(doc(db, `${STORE_PATH}/products/p1`), { name: 'Nová káva' }));
    await assertFails(deleteDoc(doc(db, `${STORE_PATH}/products/p1`)));
    await assertFails(
      updateDoc(doc(db, salePath('ownSale')), {
        prepared: true,
        items: [{ productId: 'p1', productName: 'Káva', quantity: 1, price: 60, cost: 15 }],
      })
    );
    await assertFails(deleteDoc(doc(db, salePath('existingSale'))));
    await assertFails(setDoc(doc(db, `${STORE_PATH}/reports/r2`), { totalSales: 100 }));

    // Přístup k dokumentu prodejny a připnutým položkám (catalogManage) stále funguje
    await assertSucceeds(getDoc(doc(db, STORE_PATH)));
    await assertSucceeds(updateDoc(doc(db, STORE_PATH), { pinnedProductIds: ['p1'], updatedAt: serverTimestamp() }));
  });

  it('účetní (accountant): smí číst doklady, produkty a pracovat s reporty, nesmí prodávat ani upravovat', async () => {
    await seedStoreWithMember('acc1', {
      posSell: false,
      posDiscount: false,
      posRefund: false,
      dispatchManage: false,
      receiptsView: true,
      catalogView: true,
      catalogManage: false,
      catalogDelete: false,
      reportsView: true,
      reportsClose: true,
      reportsProfit: true,
      aiUse: false,
      loyaltyManage: false,
      settingsManage: false,
    });
    const db = memberContext('acc1');

    await assertSucceeds(getDoc(doc(db, STORE_PATH)));
    await assertSucceeds(getDoc(doc(db, `${STORE_PATH}/products/p1`)));
    await assertSucceeds(getDoc(doc(db, salePath('existingSale'))));
    await assertSucceeds(getDoc(doc(db, `${STORE_PATH}/reports/r1`)));
    await assertSucceeds(setDoc(doc(db, `${STORE_PATH}/reports/r2`), { totalSales: 200 }));

    await assertFails(setDoc(doc(db, salePath('accSale')), legacySale()));
    await assertFails(deleteDoc(doc(db, salePath('existingSale'))));
    await assertFails(setDoc(doc(db, `${STORE_PATH}/products/p2`), { name: 'X', price: 10 }));
    await assertFails(setDoc(doc(db, `${STORE_PATH}/state/cart`), { items: [] }));
    await assertFails(updateDoc(doc(db, STORE_PATH), { name: 'Changed' }));
  });

  it('vedoucí (manager): spravuje provoz, ale nesmí smazat/deaktivovat prodejnu, měnit certifikát ani jinou prodejnu', async () => {
    await seedStoreWithMember('mgr1', {
      posSell: true,
      posDiscount: true,
      posRefund: true,
      dispatchManage: true,
      receiptsView: true,
      catalogView: true,
      catalogManage: true,
      catalogDelete: true,
      reportsView: true,
      reportsClose: true,
      reportsProfit: true,
      aiUse: true,
      loyaltyManage: true,
      settingsManage: true,
    });
    const db = memberContext('mgr1');

    await assertSucceeds(setDoc(doc(db, `${STORE_PATH}/products/p2`), { name: 'Čaj', price: 45 }));
    await assertSucceeds(deleteDoc(doc(db, `${STORE_PATH}/products/p1`)));
    await assertSucceeds(setDoc(doc(db, salePath('mgrRef')), { ...legacySale(), isRefund: true, totalAmount: -50, discountAmount: 5 }));
    await assertSucceeds(deleteDoc(doc(db, salePath('existingSale'))));
    await assertSucceeds(updateDoc(doc(db, STORE_PATH), { name: 'Kavárna Centrum', pinnedProductIds: ['p2'] }));

    // Nesmí deaktivovat ani smazat prodejnu, měnit certifikát, číst private/counters ani vstoupit do store2
    await assertFails(updateDoc(doc(db, STORE_PATH), { isActive: false }));
    await assertFails(deleteDoc(doc(db, STORE_PATH)));
    await assertFails(updateDoc(doc(db, STORE_PATH), { 'eet.certificate': { serial: '99' } }));
    await assertFails(getDoc(doc(db, `${STORE_PATH}/private/eet`)));
    await assertFails(getDoc(doc(db, `${STORE_PATH}/counters/receipts`)));
    await assertFails(getDoc(doc(db, `users/${UID}/stores/store2`)));
  });

  it('odebraný zaměstnanec okamžitě ztrácí přístup ke všem datům prodejny', async () => {
    await seedStoreWithMember(
      'rev1',
      {
        posSell: true,
        posDiscount: true,
        posRefund: true,
        dispatchManage: true,
        receiptsView: true,
        catalogView: true,
        catalogManage: true,
        catalogDelete: true,
        reportsView: true,
        reportsClose: true,
        reportsProfit: true,
        aiUse: true,
        loyaltyManage: true,
        settingsManage: true,
      },
      'revoked'
    );
    const db = memberContext('rev1');

    // Svůj vlastní member záznam přečte (aby UI zobrazilo důvod), ale nic z prodejny
    await assertSucceeds(getDoc(doc(db, `${STORE_PATH}/members/rev1`)));
    await assertFails(getDoc(doc(db, STORE_PATH)));
    await assertFails(getDoc(doc(db, `${STORE_PATH}/products/p1`)));
    await assertFails(getDoc(doc(db, salePath('existingSale'))));
    await assertFails(setDoc(doc(db, salePath('revSale')), legacySale()));
    await assertFails(getDoc(doc(db, `${STORE_PATH}/reports/r1`)));
  });

  it('typ prodejny restaurant: validace typu, izolace oprávnění restaurace, zákaz změny typu zaměstnancem a izolace nákladů', async () => {
    const REST_PATH = `users/${UID}/stores/rest1`;
    const RETAIL_PATH = `users/${UID}/stores/retail1`;

    // Majitel založí restauraci a běžnou prodejnu; neplatný typ selže
    await assertSucceeds(setDoc(doc(alice(), REST_PATH), { name: 'U Kola', type: 'restaurant', isActive: true }));
    await assertSucceeds(setDoc(doc(alice(), RETAIL_PATH), { name: 'Obchod', type: 'prodejna', isActive: true }));
    await assertFails(setDoc(doc(alice(), `users/${UID}/stores/badType`), { name: 'Bad', type: 'cafe', isActive: true }));
    await assertFails(updateDoc(doc(alice(), REST_PATH), { type: 'cafe' }));
    await assertSucceeds(updateDoc(doc(alice(), REST_PATH), { restaurant: { tablesEnabled: true } }));

    await seed(`${REST_PATH}/products/p1`, { name: 'Guláš', price: 199, cost: 70, soldCount: 1 });
    await seed(`${REST_PATH}/sales/s1`, { ...legacySale(), storeId: 'rest1', createdByUid: UID });
    await seed(`${REST_PATH}/reports/r1`, { totalSales: 199, totalCosts: 70 });

    // Zaměstnanec s settingsManage (bez restaurantSettings) nesmí změnit type ani pole restaurant
    await seed(`${REST_PATH}/members/setMgr`, {
      uid: 'setMgr',
      ownerUid: UID,
      storeId: 'rest1',
      status: 'active',
      permissions: { settingsManage: true, restaurantSettings: false },
    });
    await seed(`${RETAIL_PATH}/members/setMgr`, {
      uid: 'setMgr',
      ownerUid: UID,
      storeId: 'retail1',
      status: 'active',
      permissions: { settingsManage: true, restaurantSettings: true, restaurantPay: true, dispatchManage: true },
    });
    const setMgrDb = memberContext('setMgr');
    await assertFails(updateDoc(doc(setMgrDb, RETAIL_PATH), { type: 'restaurant' }));
    await assertFails(getDoc(doc(setMgrDb, RETAIL_PATH + '/restaurantSignal/live')));
    await assertSucceeds(getDoc(doc(setMgrDb, REST_PATH + '/restaurantSignal/live')));
    // Původní přepnutí mezi prodejnou a bistrem neměníme.
    await assertSucceeds(updateDoc(doc(setMgrDb, RETAIL_PATH), { type: 'bistro' }));
    await assertSucceeds(updateDoc(doc(setMgrDb, RETAIL_PATH), { type: 'prodejna' }));
    await assertFails(updateDoc(doc(setMgrDb, REST_PATH), { type: 'bistro' }));
    await assertFails(updateDoc(doc(setMgrDb, REST_PATH), { restaurant: { tablesEnabled: false } }));
    await assertSucceeds(updateDoc(doc(setMgrDb, REST_PATH), { name: 'U Kola 2' }));
    // Na prodejně nesmí zneužít restaurantSettings ani restaurantPay (i kdyby byly v DB)
    await assertFails(updateDoc(doc(setMgrDb, RETAIL_PATH), { restaurant: { hacked: true }, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(setMgrDb, `${RETAIL_PATH}/sales/hackSale`), { ...legacySale(), storeId: 'retail1' }));

    // Zaměstnanec v restauraci s restaurantSettings (bez settingsManage) upraví jen restaurant + updatedAt
    await seed(`${REST_PATH}/members/restAdmin`, {
      uid: 'restAdmin',
      ownerUid: UID,
      storeId: 'rest1',
      status: 'active',
      permissions: { restaurantSettings: true, settingsManage: false, reportsProfit: false },
    });
    const restAdminDb = memberContext('restAdmin');
    await assertSucceeds(updateDoc(doc(restAdminDb, REST_PATH), { restaurant: { zones: ['Sál'] }, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(restAdminDb, REST_PATH), { name: 'Hack', restaurant: { zones: ['Sál'] } }));
    await assertFails(updateDoc(doc(restAdminDb, REST_PATH), { type: 'bistro' }));
    await assertFails(updateDoc(doc(restAdminDb, REST_PATH), { isActive: false }));

    // Číšník se všemi 10 restauračními právy, ale BEZ reportsProfit nesmí číst/upravovat products/sales/reports přímo
    await seed(`${REST_PATH}/members/waiter`, {
      uid: 'waiter',
      ownerUid: UID,
      storeId: 'rest1',
      status: 'active',
      permissions: {
        restaurantMap: true,
        restaurantServe: true,
        restaurantOthers: true,
        restaurantMove: true,
        restaurantVoid: true,
        restaurantPay: true,
        restaurantKitchen: true,
        restaurantBar: true,
        restaurantQr: true,
        restaurantSettings: true,
        dispatchManage: true,
        reportsProfit: false,
      },
    });
    const waiterDb = memberContext('waiter');
    await assertFails(getDoc(doc(waiterDb, `${REST_PATH}/products/p1`)));
    await assertFails(updateDoc(doc(waiterDb, `${REST_PATH}/products/p1`), { soldCount: 2, updatedAt: serverTimestamp() }));
    await assertFails(getDoc(doc(waiterDb, `${REST_PATH}/sales/s1`)));
    await assertFails(updateDoc(doc(waiterDb, `${REST_PATH}/sales/s1`), { prepared: true, served: true }));
    await assertFails(getDoc(doc(waiterDb, `${REST_PATH}/reports/r1`)));
    // Úhrady stolů procházejí výhradně serverovou transakcí.
    await assertFails(getDoc(doc(waiterDb, `${REST_PATH}/restaurant/live`)));
    await assertFails(setDoc(doc(waiterDb, `${REST_PATH}/restaurant/live`), { bills: [] }));
    await assertFails(getDoc(doc(waiterDb, 'restaurantGuestOrders/order1')));
    await assertFails(getDoc(doc(waiterDb, 'restaurantGuestTokens/tok1')));
    await assertFails(setDoc(doc(waiterDb, `${REST_PATH}/sales/wSale1`), { ...legacySale(), storeId: 'rest1', createdByUid: 'waiter' }));
    await assertFails(setDoc(doc(waiterDb, `${REST_PATH}/sales/wRef`), { ...legacySale(), storeId: 'rest1', isRefund: true, totalAmount: -10 }));
    await assertFails(setDoc(doc(waiterDb, `${REST_PATH}/sales/wDisc`), { ...legacySale(), storeId: 'rest1', discountAmount: 10 }));

    // Ani v restauraci s reportsProfit + dispatchManage nesmí upravovat bistro výdej (dispatchManage platí jen pro bistro)
    await seed(`${REST_PATH}/members/restDispatch`, {
      uid: 'restDispatch',
      ownerUid: UID,
      storeId: 'rest1',
      status: 'active',
      permissions: { dispatchManage: true, reportsProfit: true },
    });
    const restDispatchDb = memberContext('restDispatch');
    await assertFails(getDoc(doc(restDispatchDb, `${REST_PATH}/sales/s1`)));
    await assertFails(updateDoc(doc(restDispatchDb, `${REST_PATH}/sales/s1`), { prepared: true, served: true }));
  });
});

it('do spuštění plateb zachová přístup pouze k vlastní prodejně', async () => {
  const flag = 'releaseFlags/billing';
  await seed(STORE_PATH, { isActive: true });
  await env.withSecurityRulesDisabled(async ctx => {
    await deleteDoc(doc(ctx.firestore(), 'billing/alice'));
  });
  const owner = alice();
  await assertFails(getDoc(doc(owner, STORE_PATH)));
  await assertFails(setDoc(doc(owner, flag), { pending: true }));
  await seed(flag, { pending: true });
  await assertSucceeds(getDoc(doc(owner, STORE_PATH)));
  await assertFails(getDoc(doc(bob(), STORE_PATH)));
  await assertFails(getDoc(doc(anon(), STORE_PATH)));
  await seed(flag, { pending: false });
  await assertFails(getDoc(doc(owner, STORE_PATH)));
});
