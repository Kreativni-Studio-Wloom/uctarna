import { randomBytes, createHash } from 'node:crypto';
import { z } from 'zod';
import { adminAuth, adminDb as db } from '@/lib/firebase-admin';
import { resolveStoreAccess } from '@/lib/employees/server';
import { requireUser, reply, errorReply, parseJson, assertEmailVerified } from '@/lib/eet/http';
import { ID_RE, paths, HttpError, newDocumentId, ts, compact } from '@/lib/eet/db';
import { prepareCatalogSync } from '@/lib/employees/catalogSync';
import { prepareNewSaleEet } from '@/lib/eet/finalize';
import { isEetEnabled, hasEetIdentity } from '@/lib/eet/flags';
import { registerSale } from '@/lib/eet/register';
import { sendServiceEmail } from '@/lib/mailer';
import { getCanonicalSiteUrl } from '@/lib/site';
import { previewReturn, refundPurchase } from '@/lib/loyalty/server/cards';
import { dispatch } from '@/lib/loyalty/server/http';
import { receiptPrefix } from '@/lib/receiptCode';
import { returnLines, returnCents } from '@/lib/receiptReturn';
import type { Sale, Store } from '@/types';

const id = z.string().regex(ID_RE);
const base = { storeId: id, ownerUid: id };
const schema = z.discriminatedUnion('action', [
  z.object({
    ...base,
    action: z.literal('share'),
    saleId: id,
    email: z.string().trim().email().max(254).optional(),
  }),
  z.object({ ...base, action: z.literal('lookup'), code: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/) }),
  z.object({
    ...base,
    action: z.literal('refund'),
    saleId: id,
    version: z.string().max(64),
    counts: z.array(z.number().int().min(0).max(100000)).min(1).max(500),
    amount: z.number().int().nonnegative(),
  }),
]);
function reject(message: string): never {
  throw new HttpError(409, 'receipt', message);
}
function linesFor(sale: Sale) {
  if (
    sale.copiedFrom ||
    sale.isTest ||
    sale.storno ||
    sale.stornoOf ||
    sale.isRefund ||
    !(sale.totalAmount > 0 || (sale.loyalty && sale.totalAmount === 0)) ||
    !sale.items?.length ||
    sale.items.some((i) => !Number.isSafeInteger(i.quantity) || i.quantity <= 0)
  )
    reject('Tento doklad nelze použít pro položkovou vratku.');
  try {
    const lines = returnLines(sale);
    const paid = sale.totalAmount - (sale.tipAmount || 0);
    const rate = sale.currency === 'EUR' ? sale.eurRate : 1;
    if (
      !rate ||
      !(paid > 0 || (sale.loyalty && paid === 0)) ||
      lines.reduce((s, l) => s + l.value, 0) > Math.round(paid * rate * 100) + Math.floor(rate / 2)
    )
      reject('Nesouhlasí částka.');
    return lines;
  } catch {
    return reject('Částky dokladu nelze bezpečně rozpočítat.');
  }
}
export async function POST(request: Request) {
  try {
    const actor = await requireUser(request);
    const b = await parseJson(request, schema);
    const { ownerUid: uid } = await resolveStoreAccess(actor, b.storeId, b.ownerUid, {
      requireAll: b.action === 'share' ? ['receiptsView'] : ['posSell', 'posRefund'],
    });
    const storeId = b.storeId;
    const sales = db.collection(paths.sales(uid, storeId));
    if (b.action === 'share') {
      const snap = await sales.doc(b.saleId).get();
      if (!snap.exists || snap.get('isTest')) reject('Sdílet lze pouze uložený ostrý doklad.');
      if (b.email) assertEmailVerified(await adminAuth.getUser(actor));
      const token = randomBytes(32).toString('base64url');
      const ref = db.collection('receiptLinks').doc(createHash('sha256').update(token).digest('hex'));
      const now = Date.now();
      await db.runTransaction(async (tx) => {
        const quota = db.collection('receiptLimits').doc(actor);
        const data = (await tx.get(quota)).data();
        const current = data && data.until > now ? data : { until: now + 3600000, links: 0, mails: 0 };
        if (current.links >= 300 || (b.email && current.mails >= 60))
          reject('Hodinový limit sdílení byl vyčerpán.');
        tx.set(quota, { ...current, links: current.links + 1, mails: current.mails + Number(!!b.email) });
        tx.create(ref, {
          uid,
          storeId,
          saleId: b.saleId,
          created: snap.createTime,
          expires: now + 365 * 86400000,
        });
      });
      const origin =
        process.env.NODE_ENV === 'development'
          ? new URL(request.url).origin
          : new URL(getCanonicalSiteUrl()).origin;
      const url = origin + '/uctenka/' + token;
      if (b.email) {
        try {
          await sendServiceEmail({
            to: b.email,
            subject: 'Vaše účtenka • Účtárna',
            text:
              'Děkujeme za nákup. Účtenku si můžete otevřít a uložit po dobu jednoho roku. Odkaz je soukromý. ' +
              url,
            html: `<div style="font:16px/1.6 sans-serif;color:#142d34"><h2>Děkujeme za nákup</h2><p>Účtenku si můžete zobrazit a vytisknout bez přihlášení.</p><a style="display:inline-block;background:#125c56;color:white;padding:12px 20px;border-radius:9px" href="${url}">Otevřít účtenku</a><p>Odkaz platí jeden rok. Uschovejte si ho v soukromí.</p></div>`,
          });
        } catch {
          throw new HttpError(502, 'email', 'Odeslání se nezdařilo. Zkuste to znovu.');
        }
        return reply({ sent: true });
      }
      return reply({ url });
    }
    if (b.action === 'lookup') {
      const prefix = receiptPrefix(b.code);
      const query = prefix
        ? sales.where('documentId', '>=', prefix).where('documentId', '<', prefix + '\uf8ff')
        : sales.where('documentId', '==', b.code);
      const matches = await query.limit(2).get();
      if (matches.empty) reject('Doklad v této prodejně nenalezen.');
      if (matches.size !== 1) reject('Kód není jednoznačný. Zadejte celé ID dokladu.');
      const snap = matches.docs[0];
      const sale = snap.data() as Sale;
      return reply({
        saleId: snap.id,
        version: snap.updateTime.valueOf(),
        number: sale.receiptNo || sale.documentId,
        date: snap.get('createdAt')?.toDate?.().toISOString(),
        lines: linesFor(sale),
        loyalty: sale.loyalty ? await previewReturn(uid, storeId, snap.id, sale.loyalty) : null,
      });
    }
    const original = sales.doc(b.saleId);
    const refund = sales.doc(newDocumentId());
    const { pending, eventIds, balance } = await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(original);
      if (!snapshot.exists || snapshot.updateTime?.valueOf() !== b.version)
        reject('Doklad se změnil. Před další vratkou ho znovu načtěte.');
      const sale = snapshot.data() as Sale;
      const lines = linesFor(sale);
      if (lines.length !== b.counts.length) reject('Neplatný výběr.');
      let amount = 0;
      const items = lines.flatMap((line, i) => {
        const n = b.counts[i];
        if (!n) return [];
        if (n + line.used > line.quantity) reject('Počet překračuje zbývající množství.');
        const cents = returnCents(line, n);
        amount += cents;
        const { productId, productName, vatRate, cost } = sale.items[i];
        const unit = Math.floor(cents / n),
          extra = cents % n;
        return [n - extra, extra].flatMap((q, j) =>
          q
            ? [
                {
                  productId,
                  productName,
                  vatRate,
                  cost,
                  price: (unit + j) / 100,
                  quantity: -q,
                  itemId: refund.id + '_' + i + '_' + j,
                },
              ]
            : [],
        );
      });
      if (!items.length || (!amount && !sale.loyalty)) reject('Vyberte položky k vrácení.');
      if (amount !== b.amount) reject('Částka vratky nesouhlasí.');
      const store = (await tx.get(db.doc(paths.store(uid, storeId)))).data() as Store;
      if (!store) reject('Prodejna nenalezena.');
      if (store.testMode) reject('Ve školicím režimu nelze vyplatit skutečnou vratku.');
      const catalog = await prepareCatalogSync(tx, db, uid, storeId, items);
      const now = new Date();
      const eet =
        isEetEnabled(store) || hasEetIdentity(sale)
          ? await prepareNewSaleEet(tx, db, uid, storeId, store, {
              now,
              notRequiredReason:
                !sale.eet || sale.eet.status === 'not_required' ? 'Původní doklad se neevidoval' : undefined,
            })
          : null;
      const adjustment = sale.loyalty
        ? await refundPurchase(
            tx,
            uid,
            storeId,
            b.saleId,
            refund.id,
            sale.loyalty,
            lines,
            b.counts,
            amount / 100,
            { uid: actor, source: 'pos' },
          )
        : null;
      eet?.commit();
      catalog.apply();
      tx.update(original, { returnedUnits: lines.map((l, i) => l.used + b.counts[i]) });
      tx.create(
        refund,
        compact({
          returnOf: b.saleId,
          loyalty: adjustment?.loyalty,
          documentId: refund.id,
          createdAt: ts(now),
          storeId,
          userId: uid,
          createdByUid: actor,
          items: catalog.items,
          served: true,
          isRefund: true,
          refundAmount: amount / 100,
          totalAmount: -amount / 100,
          finalAmount: -amount / 100,
          paymentMethod: 'cash',
          currency: 'CZK',
          ...eet?.fields,
        }),
      );
      return {
        pending: eet?.fields.eet?.status === 'pending',
        eventIds: adjustment?.eventIds ?? [],
        balance: adjustment?.loyalty.balanceAfter,
      };
    });
    dispatch(eventIds);
    if (pending) await registerSale(db, uid, storeId, refund.id, { mode: 'auto' }).catch(() => undefined);
    return reply({ number: refund.id, balance });
  } catch (e) {
    return errorReply(e, 'receipt');
  }
}
