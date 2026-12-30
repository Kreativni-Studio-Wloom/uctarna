import { beforeAll, describe, expect, it, vi } from 'vitest';

/* Proti Firestore emulátoru: `npm run test:loyalty`. Bez něj se přeskočí. */
const live = !!process.env.FIRESTORE_EMULATOR_HOST;
const mails: { to: string; subject: string; text: string; headers?: unknown; unsubscribeUrl?: string }[] = [];
vi.mock('@/lib/mailer', () => ({ sendCustomerEmail: async (m: (typeof mails)[number]) => void mails.push(m), sendServiceEmail: async () => undefined }));

// Souběžné transakce na emulátoru čekají na zámky i několik sekund.
describe.skipIf(!live)('věrnostní karty na serveru', { timeout: 30_000 }, async () => {
  const C = await import('@/lib/loyalty/server/cards');
  const P = await import('@/lib/loyalty/server/programs');
  const U = await import('@/lib/loyalty/server/customers');
  const M = await import('@/lib/loyalty/server/campaigns');
  const N = await import('@/lib/loyalty/server/notify');
  const { runAction, ACTIONS } = await import('@/lib/loyalty/server/actions');
  const { db, outboxPath, saleDoc, storeDoc, txCol, cardsCol } = await import('@/lib/loyalty/server/core');
  const { runDaily } = await import('@/lib/loyalty/server/cron');
  const { staticQr } = await import('@/lib/loyalty/codes');
  const { evaluate } = await import('@/lib/loyalty/engine');
  type SaleLoyalty = import('@/lib/loyalty/config').SaleLoyalty;

  const uid = `u${Date.now()}`;
  const admin = { uid, source: 'admin' as const };
  let pid = '';
  let n = 0;
  const act = async (action: string, args: unknown = {}, storeId = 's1') => (await runAction(action, args, { uid, actor: admin, storeId })).result as Record<string, never> & { program: { slug: string } };
  const prog = () => P.requireProgram(uid, pid);
  const newCard = async (name = 'Jana', extra: object = {}) => (await C.createCard(await prog(), { name, source: { type: 'web', storeId: null }, ...extra }, admin)).card;
  const state = async (id: string) => (await C.getCard(pid, id))!.state;

  /** Prodej tak, jak ho uloží pokladna: slevy spočítá tentýž výpočet jako v košíku. */
  async function sell(cardId: string, price: number, o: { storeId?: string; rewardIds?: string[]; settle?: boolean; extra?: object; saleId?: string } = {}) {
    const storeId = o.storeId ?? 's1';
    const p = await prog();
    const card = (await C.getCard(pid, cardId))!;
    const view = C.posCard(p, card);
    const items = [{ productId: 'kava', productName: 'Káva', price, quantity: 1 }];
    const ev = evaluate({ config: { ...p.published!, ...view.config }, card: view.state, lines: items.map((i, index) => ({ index, ...i })), storeId, now: new Date(), rewardIds: o.rewardIds });
    const saleId = o.saleId ?? `sale${++n}`;
    const loyalty: SaleLoyalty = { programId: pid, cardId, label: card.name, unit: view.state.unit, discounts: ev.discounts, discountTotal: ev.discountTotal, earned: ev.earned, spent: ev.spent, balanceAfter: null };
    await saleDoc(uid, storeId, saleId).set({ items, totalAmount: price - ev.discountTotal, finalAmount: price - ev.discountTotal, discountAmount: ev.discountTotal, currency: 'CZK', createdAt: new Date(), documentId: saleId, loyalty, ...o.extra });
    await db.doc(outboxPath(uid, storeId, saleId)).set({ op: 'settle', saleId });
    const r = o.settle === false ? null : await C.settleSale(uid, storeId, saleId);
    return { saleId, ev, r };
  }

  beforeAll(async () => {
    for (const s of ['s1', 's2', 's3']) await storeDoc(uid, s).set({ name: `Prodejna ${s}`, companyName: 'Test s.r.o.', ico: '12345678', companyAddress: 'Hlavní 1, 602 00 Brno' });
    const r = (await act('program.create', { storeIds: ['s1', 's2'], name: 'Kavárna Test' })) as unknown as { program: { id: string } };
    pid = r.program.id;
    await act('program.update', { patch: { terms: { operator: { email: 'kavarna@example.com' } }, rules: [{ id: 'r3', name: 'Třetí nákup zdarma', everyN: 3, effect: { type: 'percent', value: 100 } }], rewards: [{ id: 'w1', name: 'Sleva 20 Kč', cost: 15, effect: { type: 'amount', value: 20 } }] } });
    await act('slug.set', { slug: `kavarna-${uid}` });
    await expect(act('program.publish', {})).rejects.toThrow(/podmínky/);
    await act('program.publish', { acceptAgreement: true });
  });

  it('body se připíšou jednou, i když požadavek přijde víckrát a souběžně', async () => {
    const c = await newCard();
    const { saleId } = await sell(c.id, 100, { settle: false });
    // Emulátor při čekání na zámek někdy transakci zavře hláškou, kterou SDK (na rozdíl od té z ostrého Firestore)
    // neopakuje. Jiná chyba test shodí; doklad pak zůstává ve frontě a zkusí se znovu, jako v provozu.
    const all = await Promise.allSettled([1, 2, 3].map(() => C.settleSale(uid, 's1', saleId)));
    for (const r of all) if (r.status === 'rejected') expect(String(r.reason)).toMatch(/Transaction is invalid or closed/);
    const again = await C.settleSale(uid, 's1', saleId);
    const settled = [...all.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])), again].filter((r) => r.outcome === 'settled');
    expect(settled).toHaveLength(1);
    expect(await state(c.id)).toMatchObject({ balance: 10, purchases: 1, counters: { r3: 1 } });
    expect((await saleDoc(uid, 's1', saleId).get()).data()!.loyalty).toMatchObject({ earned: 10, balanceAfter: 10 });
    expect((await db.doc(outboxPath(uid, 's1', saleId)).get()).exists).toBe(false);
  });

  it('N-tý nákup dá slevu sám a storno vrátí body, pořadí i slevu', async () => {
    const c = await newCard();
    const a = await sell(c.id, 100);
    await sell(c.id, 100);
    const third = await sell(c.id, 100);
    expect(third.ev.discountTotal).toBe(100);
    expect(await state(c.id)).toMatchObject({ balance: 20, counters: { r3: 3 }, granted: { r3: 3 } });
    // Storno nákupu se slevou: další nákup je zase třetí.
    await C.reverseSale(uid, 's1', third.saleId, 'test');
    expect(await state(c.id)).toMatchObject({ balance: 20, counters: { r3: 2 }, granted: { r3: 0 } });
    const again = await sell(c.id, 100);
    expect(again.ev.discountTotal).toBe(100);
    // Storno staršího nákupu, který slevu odemkl: sleva se podruhé nedá.
    await C.reverseSale(uid, 's1', a.saleId, 'test');
    await C.reverseSale(uid, 's1', a.saleId, 'test'); // opakované volání nic nezmění
    expect(await state(c.id)).toMatchObject({ balance: 10, purchases: 2, counters: { r3: 2 }, granted: { r3: 3 } });
    expect((await sell(c.id, 100)).ev.discountTotal).toBe(0);
  });

  it('kartička: 5. kus za polovic, 10. zdarma, plná karta se vymění, storno vrátí všechno', async () => {
    const s = 's3';
    const r = (await act('program.create', { storeIds: [s], name: 'Kartička', config: { mode: 'stamps', stamps: { goal: 10, slots: [{ at: 5, effect: { type: 'percent', value: 50 } }, { at: 10, effect: { type: 'percent', value: 100 } }] } } }, s)) as unknown as { program: { id: string } };
    const id = r.program.id;
    await act('program.update', { patch: { terms: { operator: { email: 'k@example.com' } } } }, s);
    await act('slug.set', { slug: `karticka-${uid}` }, s);
    await act('program.publish', { acceptAgreement: true }, s);
    const p = await P.requireProgram(uid, id);
    const card = (await C.createCard(p, { name: 'Petr', source: { type: 'web', storeId: null } }, admin)).card;
    const st = async () => (await C.getCard(id, card.id))!.state;
    const buy = async (quantity: number, over: Partial<SaleLoyalty> = {}) => {
      const view = C.posCard(p, (await C.getCard(id, card.id))!);
      const items = [{ productId: 'kava', productName: 'Káva', price: 60, quantity }];
      const ev = over.late ? { discounts: [], discountTotal: 0 } : evaluate({ config: { ...p.published!, ...view.config }, card: view.state, lines: items.map((i, index) => ({ index, ...i })), storeId: s, now: new Date() });
      const saleId = `kar${++n}`;
      await saleDoc(uid, s, saleId).set({ items, totalAmount: 60 * quantity, discountAmount: ev.discountTotal, currency: 'CZK', createdAt: new Date(), loyalty: { programId: id, cardId: card.id, label: '', unit: 'stamps', discounts: ev.discounts, discountTotal: ev.discountTotal, earned: 0, spent: 0, balanceAfter: null, ...over } });
      await C.settleSale(uid, s, saleId);
      return { saleId, off: ev.discountTotal };
    };
    const first = await buy(4);
    expect(first.off).toBe(0);
    expect((await buy(1)).off).toBe(30);
    // Storno staršího nákupu neodemkne pátou podruhé.
    await C.reverseSale(uid, s, first.saleId, 'test');
    expect(await st()).toMatchObject({ balance: 1 });
    expect((await buy(4)).off).toBe(0);
    await C.adjustCard(p, card.id, 5, 'zapomenutá razítka', admin);
    expect(await st()).toMatchObject({ balance: 10, pending: 5 });
    const tenth = await buy(1);
    expect(tenth.off).toBe(60);
    expect(await st()).toMatchObject({ balance: 1, pending: 0, lifetime: 11 });
    await C.reverseSale(uid, s, tenth.saleId, 'test');
    expect(await st()).toMatchObject({ balance: 10, pending: 5 });
    expect((await buy(1)).off).toBe(60);
    // Zapomenutá karta: sleva z pátého políčka počká na další nákup.
    await buy(4, { late: true });
    expect(await st()).toMatchObject({ balance: 5 });
    expect((await buy(1)).off).toBe(30);
    expect((await db.collection('loyaltyPrograms').doc(id).collection('audit').get()).docs.filter((d) => d.data().alert && /Odměna uplatněna/.test(d.data().detail))).toHaveLength(0);
  });

  it('položková vratka vrátí odměnu po částech, poslední kus vyrovná i pořadí nákupu', async () => {
    const c = await newCard();
    await sell(c.id, 200);
    const items = [{ productId: 'kava', productName: 'Káva', price: 50, quantity: 2 }];
    const { saleId } = await sell(c.id, 100, { rewardIds: ['w1'], extra: { items } });
    const ref = saleDoc(uid, 's1', saleId);
    const { returnLines } = await import('@/lib/receiptReturn');
    const refund = (id: string) => db.runTransaction(async t => {
      const sale = (await t.get(ref)).data() as import('@/types').Sale;
      const lines = returnLines(sale);
      const r = await C.refundPurchase(t, uid, 's1', saleId, id, sale.loyalty!, lines, [1], 40, admin);
      t.update(ref, { returnedUnits: [lines[0].used + 1] });
      return r.loyalty;
    });
    expect(await refund('partial1')).toMatchObject({ earned: -4, spent: -8, balanceAfter: 17 });
    expect(await state(c.id)).toMatchObject({ balance: 17, lifetime: 24, purchases: 2 });
    expect(await refund('partial2')).toMatchObject({ earned: -4, spent: -7, balanceAfter: 20 });
    await C.reverseSale(uid, 's1', saleId, 'opakované storno');
    await C.reverseSale(uid, 's1', 'partial2', 'opakované storno');
    expect(await state(c.id)).toMatchObject({ balance: 20, lifetime: 20, purchases: 1, counters: { r3: 1 } });
    expect(await C.getCard(pid, c.id)).toMatchObject({ spentTotal: 200, savedTotal: 0 });
  });

  it('odměna odečte body až po zaplacení a smazání dokladu ji vrátí', async () => {
    const c = await newCard();
    await sell(c.id, 200);
    const s = await sell(c.id, 100, { rewardIds: ['w1'] });
    expect(s.ev).toMatchObject({ discountTotal: 20, spent: 15, earned: 8 });
    expect((await state(c.id)).balance).toBe(13);
    await saleDoc(uid, 's1', s.saleId).delete();
    await C.reverseSale(uid, 's1', s.saleId, 'smazáno');
    expect((await state(c.id)).balance).toBe(20);
  });

  it('smazaný doklad se dodatečně nepřipíše, testovací a stornovaný taky ne', async () => {
    const c = await newCard();
    const s = await sell(c.id, 100, { settle: false });
    await saleDoc(uid, 's1', s.saleId).delete();
    expect(await C.settleSale(uid, 's1', s.saleId)).toMatchObject({ outcome: 'skipped' });
    expect((await sell(c.id, 100, { extra: { isTest: true } })).r).toMatchObject({ outcome: 'skipped', reason: 'test_sale' });
    expect((await sell(c.id, 100, { extra: { storno: { saleId: 'x' } } })).r).toMatchObject({ outcome: 'skipped' });
    expect((await state(c.id)).balance).toBe(0);
  });

  it('body jsou společné pro prodejny programu, cizí prodejna je nepřipíše', async () => {
    const c = await newCard();
    await sell(c.id, 100);
    await sell(c.id, 50, { storeId: 's2' });
    expect((await state(c.id)).balance).toBe(15);
    expect((await sell(c.id, 100, { storeId: 's3' })).r).toMatchObject({ outcome: 'skipped', reason: 'program_missing' });
  });

  it('kódy: EAN i QR vedou na stejnou kartu, zrušený kód ne', async () => {
    const c = await newCard();
    const p = await prog();
    for (const code of [c.number, staticQr(c.token)]) expect(await C.resolveCode(p, code)).toMatchObject({ card: { id: c.id } });
    await expect(C.resolveCode(p, 'https://vernostni.uctarna.eu/x/karta')).rejects.toThrow(/stav bodů/);
    const { card } = await C.reissueCard(p, c.id, admin);
    await expect(C.resolveCode(p, c.number)).rejects.toThrow(/zrušen/);
    expect(await C.resolveCode(p, card.number)).toMatchObject({ card: { id: c.id } });
  });

  it('dvě pokladny: druhá dostane upozornění, po uvolnění ne; blokovaná karta neprojde', async () => {
    const c = await newCard();
    const p = await prog();
    expect((await C.holdCard(p, c.id, 'pokladna1', 's1')).heldBy).toBeNull();
    expect((await C.holdCard(p, c.id, 'pokladna2', 's2')).heldBy).toBe('s1');
    await C.releaseCard(pid, c.id, 'pokladna1');
    expect((await C.holdCard(p, c.id, 'pokladna2', 's2')).heldBy).toBeNull();
    await C.setBlocked(p, c.id, true, 'podezření', admin);
    await expect(C.holdCard(p, c.id, 'pokladna2', 's2')).rejects.toThrow(/zablokovaná/);
  });

  it('zapomenutá karta: dopočítá body, podruhé ani po lhůtě ne', async () => {
    const c = await newCard();
    const p = await prog();
    const plain = { items: [{ productId: 'k', price: 100, quantity: 1 }], discountAmount: 0, finalAmount: 100, totalAmount: 100 };
    await saleDoc(uid, 's1', 'late1').set({ ...plain, createdAt: new Date() });
    await saleDoc(uid, 's1', 'late2').set({ ...plain, createdAt: new Date(Date.now() - 25 * 3_600_000) });
    expect(await C.attachLate(p, 's1', 'late1', c.id, admin)).toMatchObject({ outcome: 'settled', earned: 10 });
    await expect(C.attachLate(p, 's1', 'late1', c.id, admin)).rejects.toThrow(/už zákazníka/);
    await expect(C.attachLate(p, 's1', 'late2', c.id, admin)).rejects.toThrow(/24 hodin/);
  });

  it('registrace, ověření e-mailu, vítací bonus po prvním nákupu, sloučení účtů a převzetí karty z pokladny', async () => {
    await act('program.update', { patch: { welcome: { amount: 5 } } });
    await act('program.publish', { notify: false });
    const p = await prog();
    const email = `jana.${uid}@example.com`;
    // Na pokladně vznikla karta bez účtu a už má nákup.
    const till = (await act('customer.create', { name: 'Jana', email, send: true, initialBalance: 7 })) as unknown as { customer: { id: string }; inviteUrl: string };
    expect(mails.some((m) => m.to === email && /registrace\?pozvanka=/.test(m.text) && !m.text.includes(till.inviteUrl))).toBe(true);
    const reg = await U.register(p, null, { name: 'Jana N.', email, marketing: true, lang: 'cs', storeId: null });
    expect(reg.otpId).toBeTruthy();
    const code = /\b(\d{6})\b/.exec(mails.filter((m) => m.to === email).pop()!.subject)![1];
    await expect(U.verifyOtp(reg.otpId!, { code: code === '000000' ? '111111' : '000000' })).rejects.toThrow(/neplatí/);
    const me = await U.verifyOtp(reg.otpId!, { code });
    expect(me).toMatchObject({ emailVerified: true, email });
    const cardId = me.cards[pid];
    expect((await state(cardId)).balance).toBe(7);
    expect((await C.getCard(pid, till.customer.id))!.status).toBe('merged');
    await sell(cardId, 100);
    expect((await state(cardId)).balance).toBe(7 + 10 + 5);
    // Druhá registrace stejným e-mailem z jiného telefonu → po ověření jeden účet.
    const reg2 = await U.register(p, null, { name: 'Jana', email, marketing: false, lang: 'cs', storeId: null });
    expect(reg2.customer.id).not.toBe(me.id);
    const code2 = /\b(\d{6})\b/.exec(mails.filter((m) => m.to === email).pop()!.subject)![1];
    const same = await U.verifyOtp(reg2.otpId!, { code: code2 });
    expect(same.id).toBe(me.id);
    expect((await state(cardId)).balance).toBe(22);

    // Zpráva jen se souhlasem, odhlášení platí hned.
    const camp = { subject: 'Nové dorty', message: 'Přijďte ochutnat.', channels: ['email'] as ('email' | 'push')[], segment: { type: 'all' as const, days: 30, tierId: null, storeId: null }, buttonLabel: '', buttonUrl: '', sendOn: null };
    const doc = await M.createCampaign(await prog(), camp, admin);
    mails.length = 0;
    expect(await M.runCampaign(pid, doc.id, Date.now() + 20_000)).toBe(true);
    expect(mails.map((m) => m.to)).toEqual([email]);
    expect(mails[0].text).toContain('Obchodní sdělení');
    expect(mails[0].unsubscribeUrl).toContain('/api/loyalty/unsubscribe');
    await U.setMarketing(await prog(), cardId, false, 'test');
    await expect(M.createCampaign(await prog(), camp, admin)).rejects.toThrow(/souhlas/);

    // Smazání účtu: částky zůstanou, osobní údaje ne.
    await U.deleteCustomer(same);
    const gone = (await C.getCard(pid, cardId))!;
    expect(gone).toMatchObject({ status: 'deleted', name: 'Smazaný zákazník', email: '', number: '' });
    const h = await C.cardHistory(pid, cardId);
    expect(h.some((t) => t.type === 'purchase' && t.amount === 100)).toBe(true);
    expect(await U.getCustomer(same.id)).toBeNull();
  });

  it('jeden účet, dva podniky: každý vidí jen svého zákazníka', async () => {
    const other = `o${uid}`;
    await storeDoc(other, 'x1').set({ name: 'Bistro', companyAddress: 'Brno' });
    const B = await runAction('program.create', { storeIds: ['x1'], name: 'Bistro' }, { uid: other, actor: { uid: other, source: 'admin' }, storeId: 'x1' });
    const bid = (B.result as { program: { id: string } }).program.id;
    await expect(runAction('customer.list', {}, { uid: other, actor: { uid: other, source: 'admin' }, programId: pid })).rejects.toThrow(/nenalezen/);
    const o = { uid: other, actor: { uid: other, source: 'admin' as const }, programId: bid };
    await expect(runAction('slug.set', { slug: (await prog()).slug }, o)).rejects.toThrow(/jiný obchod/);
    await runAction('slug.set', { slug: `bistro-${uid}` }, o);
    await runAction('program.update', { patch: { terms: { operator: { email: 'b@example.com' } } } }, o);
    await runAction('program.publish', { acceptAgreement: true }, o);
    const a = await U.register(await prog(), null, { name: 'Petr', email: `petr-${uid}@example.com`, marketing: false, lang: 'cs', storeId: null });
    // Telefon místo e-mailu už nestačí, na webu ani na pokladně.
    await expect(U.register(await prog(), null, { name: 'Petr', phone: '777 888 999', marketing: false, lang: 'cs', storeId: null } as never)).rejects.toThrow('Vyplňte e-mail');
    await expect(act('customer.create', { name: 'Petr', phone: '777 888 999' })).rejects.toThrow();
    const b = await U.register((await P.getProgram(bid, true))!, (await U.getCustomer(a.customer.id))!, { name: '', marketing: false, lang: 'cs', storeId: null });
    expect(b.customer.id).toBe(a.customer.id);
    const list = (await runAction('customer.list', {}, o)).result as { rows: { id: string }[] };
    expect(list.rows.map((r) => r.id)).toEqual([b.card.id]);
    await expect(runAction('customer.get', { cardId: a.card.id }, o)).rejects.toThrow(/nenalezena/);
    // Karta podniku A se na pokladně podniku B nenačte.
    await expect(C.resolveCode((await P.getProgram(bid))!, a.card.number)).rejects.toThrow(/jinému obchodu/);
  });

  it('změna adresy: stará přesměruje a nikdo jiný ji nedostane', async () => {
    const old = (await prog()).slug!;
    await act('slug.set', { slug: `nova-${uid}` });
    expect(await P.programBySlug(old)).toMatchObject({ redirect: `nova-${uid}` });
    expect(await P.checkSlug('admin', null)).toMatchObject({ available: false });
  });

  it('fronta, cron a expirace', async () => {
    const c = await newCard();
    const s = await sell(c.id, 100, { settle: false });
    await cardsCol(pid).doc(c.id).update({ 'state.balance': 4, 'state.lots': [{ exp: '2020-01-01', left: 4 }] });
    const r = await runDaily();
    expect(r.outbox).toMatchObject({ failed: 0 });
    expect((await txCol(pid).doc(s.saleId).get()).exists).toBe(true);
    expect((await state(c.id)).balance).toBe(10);
    expect((await C.cardHistory(pid, c.id)).some((t) => t.type === 'expire' && t.delta === -4)).toBe(true);
  });

  it('dobíhání starých pravidel a verze', async () => {
    const c = await newCard();
    await act('program.update', { patch: { points: { perCzk: 50 } } });
    await act('program.publish', { transition: 'finish', transitionDays: 10, notify: false });
    expect((await sell(c.id, 100)).r).toMatchObject({ earned: 10 });
    expect((await sell((await newCard('Nový')).id, 100)).r).toMatchObject({ earned: 2 });
    const v = (await act('program.versions')) as unknown as { versions: { version: number }[] };
    expect(v.versions.length).toBeGreaterThan(1);
    const back = (await act('program.revert', { version: 1 })) as unknown as { program: { draft: { points: { perCzk: number } } } };
    expect(back.program.draft.points.perCzk).toBe(10);
  });

  it('statistiky, simulace, CSV a import', async () => {
    expect(((await act('stats')) as unknown as { purchases: number }).purchases).toBeGreaterThan(3);
    expect(((await act('simulate.history', { days: 30 })) as unknown as { receipts: number }).receipts).toBeGreaterThan(3);
    expect(((await act('accounting')) as unknown as { rows: unknown[] }).rows.length).toBeGreaterThan(0);
    const dry = (await act('customer.import', { csv: 'Jméno;E-mail;Body\nEva;eva@example.com;12\n;x;1', confirmConsent: true })) as unknown as { valid: number; errors: unknown[] };
    expect(dry).toMatchObject({ valid: 1 });
    expect(dry.errors).toHaveLength(1);
    const csv = ((await act('customer.export')) as unknown as { csv: string }).csv;
    expect(csv).toContain('Marketingový souhlas');
    expect(Object.keys(ACTIONS).length).toBeGreaterThan(30);
  });
  void N;

  /* ——— Obrana proti zneužití ——— */

  const code = () => /\b(\d{6})\b/.exec(mails[mails.length - 1].subject)![1];
  const join = async (email: string, extra: object = {}) => {
    const r = await U.register(await prog(), null, { name: 'Eva', email, marketing: false, lang: 'cs', storeId: null, ...extra });
    const customer = await U.verifyOtp(r.otpId!, { code: code() });
    return { customer, card: (await C.getCard(pid, customer.cards[pid]))! };
  };

  const prints = async () => (await db.collection('loyaltyFootprints').where('programId', '==', pid).get()).docs.map((d) => d.data());

  it('zrušení a nová karta nevrátí bonus, blokaci ani mínus; alias adresy je tentýž člověk', async () => {
    await act('program.update', { patch: { welcome: { amount: 7, when: 'verified' } } });
    await act('program.publish', { acceptAgreement: true });
    const mail = `otisk.${uid}@example.com`;
    const a = await join(mail);
    expect(a.card).toMatchObject({ welcome: 'done', state: { balance: 7 } });
    // Alias téže schránky vedle živé karty.
    expect((await join(`otisk.${uid}+2@example.com`)).card).toMatchObject({ welcome: 'done', state: { balance: 0 } });
    // Mínus po stornu utracených bodů a blokace.
    await cardsCol(pid).doc(a.card.id).update({ 'state.balance': -5, 'state.lots': [], status: 'blocked', blockedReason: 'Smyšlené nákupy' });
    await U.leaveProgram(a.customer, pid);
    const erased = (await cardsCol(pid).doc(a.card.id).get()).data()!;
    expect(erased).toMatchObject({ status: 'deleted', email: '', name: 'Smazaný zákazník' });
    const kept = (await prints()).filter((d) => d.debt === 5);
    expect(kept).toHaveLength(1);
    expect(JSON.stringify(kept)).not.toContain('otisk');
    const again = await U.register(await prog(), (await U.getCustomer(a.customer.id))!, { name: 'Eva', marketing: false, lang: 'cs', storeId: null });
    expect(await C.getCard(pid, again.card.id)).toMatchObject({ status: 'blocked', blockedReason: 'Smyšlené nákupy', welcome: 'done', state: { balance: -5 } });
    expect((await prints()).filter((d) => d.debt === 5)).toHaveLength(0);
  });

  it('pokladna: sleva na první nákup čeká na kód z e-mailu a po smazání karty se nevrátí', async () => {
    const A = await import('@/lib/loyalty/server/actions');
    await act('program.update', { patch: { welcome: { amount: 0 }, rules: [{ id: 'prvni', name: 'První nákup', everyN: 1, repeat: false, effect: { type: 'percent', value: 10 } }] } });
    await act('program.publish', { acceptAgreement: true });
    const pos = { uid, name: 'Pokladna', source: 'pos' as const };
    const p = await prog();
    const mail = `pokladna.${uid}@example.com`;
    const create = async (email: string) => (await A.createAtTill({ program: p, actor: pos, events: [] } as never, { name: 'Iva', email, initialBalance: 0, storeId: 's1', send: true } as never)) as unknown as { card?: { id: string }; customer?: { id: string } };
    const first = await create(mail);
    const id = (first.card ?? first.customer)!.id;
    const buy = async (cardId: string) => {
      const card = (await C.getCard(pid, cardId))!;
      const v = C.posCard(p, card);
      return evaluate({ config: { ...p.published!, ...v.config }, card: v.state, lines: [{ index: 0, productId: 'k', price: 100, quantity: 1 }], storeId: 's1', now: new Date(), hold: !card.verified });
    };
    expect(await buy(id)).toMatchObject({ discountTotal: 0, held: [{ ruleId: 'prvni', amount: 10 }] });
    // Nákup bez slevy ji nevyčerpá.
    await sell(id, 100, { extra: { loyalty: { programId: pid, cardId: id, label: 'Iva', unit: 'points', discounts: [], discountTotal: 0, earned: 10, spent: 0, balanceAfter: null, unverified: 'held' } } });
    const right = code();
    await expect(U.verifyAtTill(p, id, right === '000000' ? '111111' : '000000', pos)).rejects.toThrow(/neplatí/);
    expect(await U.verifyAtTill(p, id, right, pos)).toBe(id);
    await expect(U.verifyAtTill(p, id, right, pos)).rejects.toThrow(/neplatí/);
    expect(await C.getCard(pid, id)).toMatchObject({ verified: true });
    expect((await buy(id)).discountTotal).toBe(10);
    await sell(id, 100);
    expect((await buy(id)).discountTotal).toBe(0);
    // Smazaná karta a nová se stejným e-mailem (i přes alias).
    await act('customer.erase', { cardId: id });
    expect((await prints()).filter((d) => d.granted?.prvni)).toHaveLength(1);
    const again = await create(`pokladna.${uid}+znovu@example.com`);
    const id2 = (again.card ?? again.customer)!.id;
    expect((await buy(id2)).held).toHaveLength(1);
    const live = await U.verifyAtTill(p, id2, code(), pos);
    expect(await buy(live)).toMatchObject({ discountTotal: 0, held: [] });
  });

  it('registrace z odkazu v e-mailu už další kód nechce, z QR na pokladně ano', async () => {
    const p = await prog();
    const reg = async (mail: string, mailed: boolean) => {
      const c = await newCard('Ela', { email: mail });
      return U.register(p, null, { name: 'Ela', email: mail, marketing: false, lang: 'cs', storeId: null, claim: (await U.createClaim(p, c, mailed)).split('pozvanka=')[1] });
    };
    const a = await reg(`odkaz.${uid}@example.com`, true);
    expect(a).toMatchObject({ otpId: null, customer: { emailVerified: true }, card: { verified: true } });
    const b = await reg(`qr.${uid}@example.com`, false);
    expect(b.otpId).toBeTruthy();
    expect(b.card.verified).toBe(false);
  });

  it('podnik se starou doložkou otisky nevede', async () => {
    const before = (await prints()).length;
    const x = await join(`stara.${uid}@example.com`);
    await db.doc(`loyaltyPrograms/${pid}`).update({ 'agreement.version': '1.0' });
    P.dropProgramCache(pid);
    await U.leaveProgram(x.customer, pid);
    expect(await prints()).toHaveLength(before);
    await db.doc(`loyaltyPrograms/${pid}`).update({ 'agreement.version': '1.1' });
    P.dropProgramCache(pid);
  });

  it('doporučení: až po ověření a nákupu od 100 Kč, nejvýš daný počet odměn měsíčně, storno bonus vrátí', async () => {
    await act('program.update', { patch: { welcome: { amount: 0 }, rules: [], referral: { enabled: true, bonus: 9, monthlyLimit: 1 } } });
    await act('program.publish', { acceptAgreement: true });
    const host = await join(`host.${uid}@example.com`);
    const unverified = await U.register(await prog(), null, { name: 'Bez', email: `bez.${uid}@example.com`, marketing: false, lang: 'cs', storeId: null, referral: host.card.id });
    await sell(unverified.card.id, 200);
    expect((await state(host.card.id)).balance).toBe(0);
    const one = await join(`jedna.${uid}@example.com`, { referral: host.card.id });
    await sell(one.card.id, 50);
    expect((await state(host.card.id)).balance).toBe(0);
    const big = await sell(one.card.id, 100);
    expect((await state(host.card.id)).balance).toBe(9);
    expect((await state(one.card.id)).balance).toBe(5 + 10 + 9);
    // Druhý kamarád: strop doporučitele je plný, nový zákazník bonus dostane.
    const two = await join(`dve.${uid}@example.com`, { referral: host.card.id });
    const capped = await sell(two.card.id, 100);
    expect((await state(two.card.id)).balance).toBe(19);
    expect((await state(host.card.id)).balance).toBe(9);
    await C.reverseSale(uid, 's1', capped.saleId, 'test');
    expect((await state(host.card.id)).balance).toBe(9);
    await C.reverseSale(uid, 's1', big.saleId, 'test');
    expect((await state(host.card.id)).balance).toBe(0);
    // Doporučit sám sebe přes alias nejde.
    const self = await U.register(await prog(), null, { name: 'Já', email: `host.${uid}+x@example.com`, marketing: false, lang: 'cs', storeId: null, referral: host.card.id });
    expect(self.card.referral).toBe('none');
  });

  it('narozeniny: jednou zadat, smazat jde, bonus nejdřív po 30 dnech, opravu dělá obchod', async () => {
    await act('program.update', { patch: { referral: { enabled: false }, birthday: { enabled: true, bonus: 11 } } });
    await act('program.publish', { acceptAgreement: true });
    const { pragueParts } = await import('@/lib/loyalty/engine');
    const today = pragueParts(new Date()).day.slice(5);
    const x = await join(`naroz.${uid}@example.com`, { birthday: `1990-${today === '02-29' ? '02-28' : today}` });
    await expect(U.updateProfile((await U.getCustomer(x.customer.id))!, { birthday: '1990-01-01' })).rejects.toThrow(/jen jednou/);
    await U.updateProfile((await U.getCustomer(x.customer.id))!, { name: 'Eva B.', birthday: x.customer.birthday });
    await sell(x.card.id, 100);
    const daily = async () => { await db.doc(`loyaltyPrograms/${pid}`).update({ daily: { day: '', cursor: '', done: true } }); await runDaily(); };
    await daily();
    expect((await state(x.card.id)).balance).toBe(10);
    await cardsCol(pid).doc(x.card.id).update({ birthday: today, birthdaySetAt: new Date(Date.now() - 31 * 86_400_000).toISOString() });
    await daily();
    expect((await state(x.card.id)).balance).toBe(21);
    const none = await U.updateProfile((await U.getCustomer(x.customer.id))!, { birthday: null });
    expect((await C.getCard(pid, x.card.id))!.birthday).toBeNull();
    await expect(U.updateProfile(none, { birthday: '1990-01-01' })).rejects.toThrow(/jen jednou/);
    await act('customer.birthday', { cardId: x.card.id, birthday: '05-20' });
    await U.updateProfile(none, { name: 'Eva C.' });
    expect(await C.getCard(pid, x.card.id)).toMatchObject({ birthday: '05-20', name: 'Eva C.' });
  });

  it('po ověření e-mailu zůstane přihlášený jen ten, kdo ho prokázal', async () => {
    const mail = `relace.${uid}@example.com`;
    const reg = async () => { const r = await U.register(await prog(), null, { name: 'Ota', email: mail, marketing: false, lang: 'cs', storeId: null }); const s = await U.createSession(r.customer.id, 'test'); await db.doc(`loyaltyPasskeys/pk${r.customer.id}`).set({ customerId: r.customer.id, name: 'x', createdAt: new Date().toISOString() }); return { r, s: (await U.sessionCustomer(s.token))!, token: s.token }; };
    // Kód zadaný jinde: zakladatel účtu přijde o přihlášení i passkey.
    const a = await reg();
    await U.verifyOtp(a.r.otpId!, { code: code() });
    expect(await U.sessionCustomer(a.token)).toBeNull();
    expect(await U.listPasskeys(a.r.customer.id)).toHaveLength(0);
    // Kód zadaný v téže relaci: nic se neodhlásí.
    await U.deleteCustomer((await U.getCustomer(a.r.customer.id))!);
    const b = await reg();
    await U.verifyOtp(b.r.otpId!, { code: code() }, { customerId: b.r.customer.id, sessionId: b.s.sessionId });
    expect(await U.sessionCustomer(b.token)).not.toBeNull();
    expect(await U.listPasskeys(b.r.customer.id)).toHaveLength(1);
  });

  it('proměnlivý QR: číslo jen sbírá, odměnu povolí QR nebo PIN a platí jen na téže pokladně', async () => {
    await act('program.update', { patch: { birthday: { enabled: false }, dynamicQr: true } });
    await act('program.publish', { acceptAgreement: true });
    const p = await prog();
    const c = await newCard('Quido');
    const byNumber = await C.resolveCode(p, c.number);
    expect(byNumber).toMatchObject({ live: false });
    expect(await C.resolveCode(p, C.qrContent(c, { dynamicQr: true }))).toMatchObject({ live: true });
    const hold = async (session: string, qr = false, force = false) => C.posCard(p, (await C.holdCard(p, c.id, session, 's1', force, qr)).card).needsPin;
    expect(await hold('pokladna1')).toBe(true);
    expect(await hold('pokladna1', true)).toBe(false);
    expect(await hold('pokladna1')).toBe(false);
    expect(await hold('pokladna2', false, true)).toBe(true);
  });

  it('PIN: úpravy se sčítají za den, bez nastaveného PINu nejdou, cizí prodejna nepomůže', async () => {
    const { adjustFits, requireManager } = await import('@/lib/loyalty/server/pin');
    const { hashProfitPin } = await import('@/lib/profit-pin');
    expect(await adjustFits(pid, 1, 0)).toBe(false);
    expect(await adjustFits(pid, 30, 50)).toBe(true);
    expect(await adjustFits(pid, -15, 50)).toBe(true);
    expect(await adjustFits(pid, 10, 50)).toBe(false);
    expect(await adjustFits(pid, 5, 50)).toBe(true);
    await expect(requireManager(uid, 's1', undefined, { strict: true })).rejects.toMatchObject({ code: 'pin_not_set' });
    await requireManager(uid, 's1', undefined, { strict: false });
    await db.doc(`profitProtection/${uid}_s1`).set({ enabled: true, ...hashProfitPin('1234'), attempts: 0, lockedUntil: 0 });
    await expect(requireManager(uid, 's1', undefined, { strict: true })).rejects.toMatchObject({ code: 'pin_required' });
    await expect(requireManager(uid, 's1', '9999', { strict: true })).rejects.toMatchObject({ code: 'bad_pin' });
    await requireManager(uid, 's1', '1234', { strict: true });
    // MCP zůstává beze změny: má vlastní oprávnění.
    const c = await newCard('Mcp');
    await runAction('customer.adjust', { cardId: c.id, delta: 5, reason: 'test' }, { uid, actor: { uid, source: 'mcp' }, storeId: 's1' });
    expect((await state(c.id)).balance).toBe(5);
  });
});
