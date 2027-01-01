import { liveBytes } from '@/lib/restaurant/guestShare';
import { getSumUpApiKey } from '@/lib/sumup-server';
import { adminDb as db } from '@/lib/firebase-admin';
import { requireUser, reply, errorReply, parseJson } from '@/lib/eet/http';
import { paths } from '@/lib/eet/db';
import { resolveStoreAccess } from '@/lib/employees/server';
import { command, check, permit, mutate } from '@/lib/restaurant/service';
import type { Live } from '@/lib/restaurant/model';
export const preferredRegion = 'fra1';
export async function POST(req: Request) {
  try {
    const uid = await requireUser(req),
      c = await parseJson(req, command);
    const a = await resolveStoreAccess(uid, c.storeId, c.ownerUid),
      p = a.permissions;
    permit(
      a.store.type === 'restaurant' &&
        (p.posSell ||
          p.restaurantMap ||
          p.restaurantServe ||
          p.restaurantKitchen ||
          p.restaurantBar ||
          p.restaurantSettings ||
          p.restaurantQr),
    );
    const root = db.doc(paths.store(a.ownerUid, a.storeId)),
      ref = root.collection('restaurant').doc('live');
    if (c.action === 'catalog' || c.action === 'menuRead') {
      permit(p.restaurantServe || p.restaurantSettings || p.posSell);
      const editor = c.action === 'menuRead';
      if (editor) permit(p.restaurantSettings);
      const live = editor ? ((await ref.get()).data() as Live | undefined) : undefined;
      return reply({
        ...(editor ? { rules: live?.menuRules, version: live?.menuVersion ?? 0 } : {}),
        menu: (await root.collection('products').get()).docs.flatMap((d) => {
          const v = d.data();
          return v.isTestProduct ||
            v.isActive === false ||
            v.available === false ||
            !Number.isFinite(v.price) ||
            v.price < 0
            ? []
            : [
                {
                  id: d.id,
                  name: v.name,
                  ean: typeof v.ean === 'string' ? v.ean : undefined,
                  category: v.category ?? '',
                  price: v.price,
                  vatRate: v.vatRate,
                  isExtra: !!v.isExtra,
                },
              ];
        }),
      });
    }
    const empty: Live = { rooms: [], bills: [], bar: [], wait: 15, version: 0 };
    if (c.action === 'read') {
      const s = ((await ref.get()).data() as Live) ?? empty;
      const payments = s.payments ?? {};
      return reply({
        ...s,
        terminalEnabled:
          !!getSumUpApiKey() &&
          !!process.env.SUMUP_MERCHANT_CODE &&
          process.env.RESTAURANT_SUMUP_STORE === a.storeId &&
          process.env.RESTAURANT_SUMUP_OWNER === a.ownerUid,
        visitEnds: undefined,
        qrReservations: undefined,
        payments: Object.fromEntries(
          Object.entries(payments).filter(([, v]) => v.uid === uid && p.restaurantPay),
        ),
        prepaidTickets: p.restaurantServe ? (s.tickets ?? []).filter((t) => t.prepaid) : [],
        tickets: (s.tickets ?? []).filter((t) =>
          t.line.station === 'bar' ? p.restaurantBar : p.restaurantKitchen,
        ),
        bills:
          p.restaurantMap || p.restaurantServe
            ? s.bills.map((b) =>
                p.restaurantOthers || b.waiter === uid || (!b.waiter && p.restaurantServe)
                  ? b
                  : { ...b, lines: b.lines.map((l) => ({ ...l, productName: '', note: '', productId: '' })) },
              )
            : [],
      });
    }
    await db.runTransaction(async (tx) => {
      const event = root.collection('restaurantEvents').doc(c.key);
      const prev = await tx.get(event);
      if (prev.exists) {
        check(prev.get('uid') === uid && prev.get('action') === c.action);
        return;
      }
      const s = ((await tx.get(ref)).data() as Live) ?? empty;
      const products = new Map<string, FirebaseFirestore.DocumentData>();
      if (c.action === 'send') {
        permit(p.restaurantServe);
        const ids = [...new Set(c.draft?.flatMap((d) => (d.quick ? [] : [d.product, ...d.extras])))];
        check(ids.length <= 200);
        if (ids.length) {
          for (const d of await tx.getAll(...ids.map((id) => root.collection('products').doc(id))))
            if (d.exists) products.set(d.id, d.data()!);
        }
      }
      const edit = c.action === 'menu' ? c.productEdit : undefined;
      if (edit) {
        permit(p.restaurantSettings && p.catalogManage);
        const product = await tx.get(root.collection('products').doc(edit.id));
        check(
          product.exists &&
            product.get('name') === edit.previousName &&
            product.get('price') === edit.previousPrice,
          'Název nebo cena se mezitím změnily. Zavřete úpravy a obnovte lístek.',
        );
      }
      if ((c.action === 'config' || c.action === 'menu') && c.categories?.length) {
        permit(p.restaurantSettings && p.catalogManage);
        const docs = await tx.getAll(...c.categories.map((item) => root.collection('products').doc(item.id)));
        for (const [index, product] of docs.entries()) {
          const item = c.categories[index];
          check(
            product.exists && (product.data()?.category ?? '') === item.previous,
            'Kategorie se změnila. Obnovte nabídku.',
          );
          tx.update(product.ref, { category: item.category });
        }
      }
      if (edit)
        tx.update(root.collection('products').doc(edit.id), {
          name: edit.name,
          price: edit.price,
          updatedAt: new Date(),
        });
      const before = s.bills.find((b) => b.id === c.bill);
      const original = before?.lines;
      mutate(s, c, a, products);
      if (before?.orderId) {
        const closed = !s.bills.some((b) => b.id === before.id);
        if (c.action === 'approve' || closed) {
          const at = new Date().toISOString();
          tx.update(
            db.doc('restaurantGuestOrders/' + before.orderId),
            closed
              ? { status: 'rejected', approvedAt: null, updatedAt: at }
              : { status: 'approved', approvedAt: at, updatedAt: at },
          );
        }
      }
      s.version++;
      // Nechat rezervu pro kopii zamčených položek a pro dokončení rozpracovaných plateb.
      const limit = ['send', 'publish', 'config', 'menu'].includes(c.action) ? 640000 : 860000;
      check(liveBytes(s) < limit, 'Příliš mnoho otevřených objednávek.');
      tx.set(ref, s);
      tx.set(root.collection('restaurantSignal').doc('live'), { version: s.version });
      tx.create(event, {
        uid,
        at: Date.now(),
        ...c,
        ...(c.action === 'void' || c.action === 'reject' ? { original } : {}),
      });
    });
    return reply({ ok: true });
  } catch (e) {
    return errorReply(e, 'restaurant');
  }
}
