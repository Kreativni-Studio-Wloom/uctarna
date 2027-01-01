import { choiceError, menuChoiceError, optionsFor } from './menu';
import { z } from 'zod';
import { randomUUID, randomBytes } from 'node:crypto';
import { HttpError, ID_RE } from '@/lib/eet/db';
import type { ResolvedStoreAccess } from '@/lib/employees/server';
import { isQuickSaleProductId } from '@/lib/quickSaleId';
import { cents, discountCents, isTable, split, type Live, type Line, type Bill } from './model';
const id = z.string().regex(ID_RE);
const name = z.string().trim().min(1).max(100);
const fixture = z.object({
  id,
  name: z.string().max(100),
  type: z.enum([
    'round',
    'oval',
    'square',
    'long',
    'seat',
    'wall',
    'door',
    'window',
    'column',
    'bar',
    'kitchen',
    'wc',
    'entrance',
    'text',
  ]),
  x: z.number().min(0).max(1200),
  y: z.number().min(0).max(800),
  w: z.number().positive().max(1600),
  h: z.number().positive().max(1600),
  seats: z.number().int().min(0).max(100),
  angle: z.number().finite(),
  uncertain: z.boolean().optional(),
});
export const command = z.object({
  storeId: id,
  ownerUid: id,
  key: id,
  action: z.enum([
    'read',
    'catalog',
    'menuRead',
    'menu',
    'publish',
    'config',
    'send',
    'guests',
    'approve',
    'reject',
    'stage',
    'move',
    'void',
    'paying',
    'lock',
    'unlock',
  ]),
  rooms: z
    .array(z.object({ id, name, objects: z.array(fixture).max(500) }))
    .max(30)
    .optional(),
  wait: z.number().int().min(1).max(600).optional(),
  productEdit: z
    .object({
      id,
      name: z.string().trim().min(1).max(200),
      price: z.number().finite().min(0).lt(1e7),
      previousName: z.string(),
      previousPrice: z.number().finite(),
    })
    .optional(),
  categories: z
    .array(z.object({ id, category: z.string().trim().max(100), previous: z.string().max(200) }))
    .max(400)
    .optional(),
  menuRules: z
    .object({
      sections: z.array(name).max(100),
      order: z.array(id).max(3000).optional(),
      groups: z
        .array(
          z.object({
            id,
            name,
            ids: z.array(id).max(300),
            min: z.number().int().min(0).max(15),
            max: z.number().int().min(1).max(15),
          }),
        )
        .max(60),
      dishes: z.record(
        id,
        z.object({
          allExtras: z.boolean().optional(),
          groups: z.array(id).max(60),
          allergens: z.array(z.number().int().min(1).max(14)).max(14),
          info: z.string().trim().max(300),
        }),
      ),
    })
    .optional(),
  bar: z.array(id).max(3000).optional(),
  version: z.number().int().optional(),
  bill: id.optional(),
  revision: z.number().int().optional(),
  table: id.optional(),
  target: id.optional(),
  targetRevision: z.number().int().optional(),
  guests: z.number().int().min(1).max(200).optional(),
  discount: z
    .object({
      type: z.enum(['amount', 'percentage']),
      value: z.number().finite().positive(),
    })
    .optional(),
  draft: z
    .array(
      z.object({
        product: id,
        note: z.string().max(200),
        extras: z.array(id).max(15),
        quick: z
          .object({
            name: name.max(80),
            price: z.number().positive().max(999999.99).multipleOf(0.01),
            vatRate: z.union([z.literal(0), z.literal(12), z.literal(21)]).optional(),
          })
          .optional(),
      }),
    )
    .min(1)
    .max(100)
    .optional(),
  selected: z.array(id).max(500).optional(),
  amount: z.number().int().positive().optional(),
  reason: z.string().trim().min(2).max(200).optional(),
  stage: z.enum(['preparing', 'ready', 'served']).optional(),
  item: id.optional(),
});
export function check(value: unknown, msg = 'Objednávka se změnila. Obnovte výběr.'): asserts value {
  if (!value) throw new HttpError(409, 'conflict', msg);
}
export function permit(ok: boolean) {
  if (!ok) throw new HttpError(403, 'denied', 'Chybí oprávnění.');
}
export function mutate(
  s: Live,
  c: z.infer<typeof command>,
  a: ResolvedStoreAccess,
  products: Map<string, FirebaseFirestore.DocumentData>,
  now = Date.now(),
) {
  const p = a.permissions,
    u = a.actorUid;
  const tables = () => s.rooms.flatMap((r) => r.objects.filter(isTable).map((f) => f.id));
  const own = (b: Bill) => b.waiter === u || p.restaurantOthers;
  const b = s.bills.find((x) => x.id === c.bill);
  const selected = c.selected ?? [];
  const remove = (bill: Bill) => {
    s.bills = s.bills.filter((x) => x !== bill);
  };
  const tickets = (s.tickets ??= []);
  const payments = (s.payments ??= {});
  if (c.action === 'publish' || c.action === 'config' || c.action === 'menu') {
    permit(p.restaurantSettings);
    if (c.action === 'menu') {
      check(
        c.menuRules && c.version === (s.menuVersion ?? 0),
        'Jídelní lístek se mezitím změnil. Zavřete úpravy a obnovte lístek.',
      );
      if (c.productEdit || c.categories?.length) permit(p.catalogManage);
    } else {
      check(c.version === (c.action === 'publish' ? (s.layoutVersion ?? 0) : s.version));
    }
    if (c.action !== 'publish') {
      if (c.menuRules) {
        const { groups, sections } = c.menuRules;
        check(
          new Set(sections).size === sections.length &&
            new Set(groups.map((g) => g.id)).size === groups.length,
          'Zkontrolujte názvy sekcí.',
        );
        check(
          groups.every((g) => g.min <= g.max && (!g.min || g.ids.length)),
          'Povinná skupina musí mít dostupné volby a správný počet.',
        );
        const conflict = menuChoiceError(c.menuRules);
        check(!conflict, conflict);
        s.menuRules = c.menuRules;
        s.menuVersion = (s.menuVersion ?? 0) + 1;
      }
      if (c.action === 'config') {
        check(c.bar && c.wait);
        s.wait = c.wait;
        s.bar = c.bar;
      }
    } else {
      check(c.rooms);
      s.rooms = c.rooms;
      s.layoutVersion = (s.layoutVersion ?? 0) + 1;
      const ids = s.rooms.flatMap((r) => [r.id, ...r.objects.map((f) => f.id)]);
      check(
        new Set(ids).size === ids.length &&
          s.rooms.every((r) => r.objects.every((f) => !isTable(f) || f.name.trim())),
        'Zkontrolujte názvy a identifikátory stolů.',
      );
      check(
        s.bills.every((x) => tables().includes(x.table)) &&
          tickets.every((t) => tables().includes(t.table)) &&
          Object.values(s.qrReservations ?? {}).every((r) => tables().includes(r.table)),
        'Nejdřív přesuňte otevřené objednávky a dokončete výdej.',
      );
    }
    return;
  }
  if (c.action === 'stage') {
    const ids = new Set(c.item ? [c.item] : selected);
    const batch = tickets.filter((t) => ids.has(t.line.itemId));
    const first = batch[0];
    check(first && batch.length === ids.size && c.stage, 'Objednávka se změnila. Obnovte seznam.');
    permit(first.line.station === 'bar' ? p.restaurantBar : p.restaurantKitchen);
    const next: Partial<Record<Line['status'], Line['status']>> = {
      sent: 'preparing',
      preparing: 'ready',
      ready: 'served',
    };
    // Validate the entire selection before changing any item.
    check(
      batch.every(
        (t) =>
          t.table === first.table &&
          t.line.round === first.line.round &&
          t.line.station === first.line.station &&
          next[t.line.status] === c.stage,
      ),
      'Stav položek se změnil. Obnovte seznam.',
    );
    for (const { line } of batch) {
      line.status = c.stage;
      line.changed = now;
    }
    for (const bill of s.bills) {
      for (const line of bill.lines) {
        if (!ids.has(line.itemId)) continue;
        line.status = c.stage;
        line.changed = now;
      }
    }
    if (c.stage === 'served') s.tickets = tickets.filter((t) => !ids.has(t.line.itemId));
    return;
  }
  if (c.bill) check(b && b.revision === c.revision);
  if (c.action === 'approve' || c.action === 'reject') {
    permit(p.restaurantServe);
    check(b?.guest && !b.waiter && !b.lock && b.lines.every((l) => l.status === 'pending'));
    if (c.action === 'reject') {
      remove(b);
      return;
    }
    b.waiter = u;
    b.revision++;
    for (const l of b.lines) {
      l.status = 'sent';
      l.changed = now;
      tickets.push({ table: b.table, bill: b.id, line: { ...l } });
    }
    return;
  }
  if (b) {
    permit(own(b));
    check(!b.lock || c.action === 'unlock', 'Probíhá platba.');
    check(b.waiter);
    b.revision++;
  }
  if (c.action === 'send') {
    check(!b?.guest, 'K objednávce přes QR kód nelze přidávat položky. Vytvořte novou objednávku.');
    permit(p.restaurantServe);
    if (c.discount) permit(p.posDiscount);
    check(c.draft && c.table && tables().includes(c.table) && (!b || b.table === c.table));
    const dest = b ?? {
      id: randomUUID(),
      waiter: u,
      created: now,
      guests: c.guests ?? 1,
      table: c.table,
      paying: false,
      revision: 1,
      lines: [] as Line[],
    };
    if (!b) s.bills.push(dest);
    const added: Line[] = [];
    for (const d of c.draft) {
      if (d.quick) {
        permit(p.posSell);
        check(isQuickSaleProductId(d.product) && !d.extras.length, 'Neplatný rychlý prodej.');
      }
      const error = choiceError(optionsFor(s.menuRules, d.product), d.extras);
      check(!error, error);
      const parent = randomUUID(),
        station = s.bar.includes(d.product) ? 'bar' : 'kitchen';
      for (const [index, productId] of [d.product, ...d.extras].entries()) {
        const prod: FirebaseFirestore.DocumentData | undefined = d.quick ?? products.get(productId);
        check(
          prod &&
            !!prod.isExtra === index > 0 &&
            !prod.isTestProduct &&
            prod.isActive !== false &&
            prod.available !== false &&
            Number.isFinite(prod.price) &&
            prod.price >= 0 &&
            prod.price < 1e7 &&
            typeof prod.name === 'string',
          'Položka není dostupná.',
        );
        const line: Line = {
          itemId: index ? randomUUID() : parent,
          parentItemId: index ? parent : null,
          productId,
          productName: prod.name,
          price: Math.round(prod.price * 100) / 100,
          quantity: 1,
          station,
          status: 'sent',
          note: index ? '' : d.note,
          round: c.key,
          at: now,
          changed: now,
          ...([0, 12, 21].includes(prod.vatRate) ? { vatRate: prod.vatRate } : {}),
        };
        added.push(line);
      }
    }
    // Fix the net prices for this round so splitting, moving and QR payments keep the discount.
    const gross = cents(added);
    const reduction = discountCents(gross, c.discount);
    if (c.discount)
      check(
        c.discount.type === 'percentage'
          ? c.discount.value <= 100
          : Math.round(c.discount.value * 100) <= gross,
        'Sleva je vyšší než cena položek.',
      );
    let subtotal = 0,
      allocated = 0;
    for (const line of added) {
      if (reduction) {
        const price = cents([line]);
        subtotal += price;
        const next = Math.round((subtotal / gross) * reduction);
        line.originalPrice = line.price;
        line.price = (price - (next - allocated)) / 100;
        allocated = next;
      }
      dest.lines.push(line);
      tickets.push({ table: dest.table, bill: dest.id, line: { ...line } });
    }
    check(dest.lines.length <= 500);
    return;
  }
  check(b);
  if (c.action === 'guests') {
    permit(p.restaurantServe);
    check(c.guests);
    b.guests = c.guests;
  } else if (c.action === 'paying') {
    permit(p.restaurantServe);
    b.paying = !b.paying;
    if (b.paying) b.payingAt = now;
    else delete b.payingAt;
  } else if (c.action === 'lock' || c.action === 'unlock') {
    permit(p.restaurantPay);
    if (c.action === 'unlock') {
      check(b.lock && payments[b.lock]?.bill === b.id && !payments[b.lock].terminal);
      permit(payments[b.lock].uid === u || a.isOwner);
      delete payments[b.lock];
      b.lock = null;
      return;
    }
    const lock = randomBytes(5).toString('hex').toUpperCase();
    check(!payments[lock]);
    try {
      payments[lock] = { uid: u, bill: b.id, ...split(b.lines, selected, c.amount) };
    } catch {
      check(false, 'Neplatná částka nebo výběr.');
    }
    b.lock = lock;
  } else {
    check(c.action === 'move' || c.action === 'void');
    const moving = b.lines.filter((l) => !selected.length || selected.includes(l.parentItemId || l.itemId));
    check(moving.length);
    const ids = new Set(moving.map((l) => l.itemId));
    if (c.action === 'void') {
      permit(p.restaurantVoid);
      check(c.reason);
      s.tickets = tickets.filter((t) => !ids.has(t.line.itemId));
    } else {
      permit(p.restaurantMove);
      check(c.table && tables().includes(c.table));
      let dest = s.bills.find((x) => x.id === c.target);
      if (c.target) {
        check(
          dest &&
            dest !== b &&
            dest.waiter &&
            !dest.lock &&
            dest.table === c.table &&
            dest.revision === c.targetRevision &&
            !dest.guest &&
            !b.guest,
        );
        permit(own(dest));
      } else if (moving.length === b.lines.length) {
        b.table = c.table;
        dest = b;
      } else {
        check(!b.guest);
        dest = { ...b, table: c.table, lines: [], id: randomUUID(), guests: 1, revision: 0 };
        s.bills.push(dest);
      }
      for (const t of tickets)
        if (ids.has(t.line.itemId)) {
          t.table = c.table;
          t.bill = dest.id;
        }
      if (dest === b) return;
      dest.lines.push(...moving);
      dest.revision++;
      check(dest.lines.length <= 500);
    }
    b.lines = b.lines.filter((l) => !ids.has(l.itemId));
    if (!b.lines.length) remove(b);
  }
}
