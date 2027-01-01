import { menuChoiceError, menuOrder } from '@/lib/restaurant/menu';
import { readyOrderCounts, tableAttention } from '@/lib/restaurant/attention';
import { describe, it, expect } from 'vitest';
import { ALL_PERMISSIONS_TRUE, ALL_PERMISSIONS_FALSE, canAccessStoreView } from '@/lib/employees/permissions';
import { command, mutate } from '@/lib/restaurant/service';
import { cents, split, type Live } from '@/lib/restaurant/model';
import type { ResolvedStoreAccess } from '@/lib/employees/server';
function setup() {
  const s: Live = {
    rooms: [
      {
        id: 'room',
        name: 'Sál',
        objects: ['a', 'b'].map((id) => ({
          id,
          name: id,
          x: 40,
          y: 40,
          w: 50,
          h: 50,
          seats: 4,
          angle: 0,
          type: 'square',
        })),
      },
    ],
    bar: ['beer'],
    wait: 15,
    bills: [],
    version: 1,
  };
  const a: ResolvedStoreAccess = {
    actorUid: 'u',
    ownerUid: 'u',
    isOwner: true,
    role: 'owner',
    permissions: { ...ALL_PERMISSIONS_TRUE },
    store: {},
    storeId: 's',
  };
  const products = new Map([
    ['beer', { name: 'Pivo', price: 59.9, isExtra: false }],
    ['extra', { name: 'Sirup', price: 5, isExtra: true }],
  ]);
  let i = 0;
  const run = (action: string, data: object = {}) =>
    mutate(s, command.parse({ key: 'op' + i++, action, ownerUid: 'u', storeId: 's', ...data }), a, products);
  const draft = [{ product: 'beer', extras: ['extra'], note: 'Malé' }];
  run('send', { table: 'a', draft });
  const b = s.bills[0];
  const edit = (action: string, data: object = {}) =>
    run(action, { bill: b.id, revision: b.revision, ...data });
  return { run, edit, s, a, b, draft };
}
describe('Provoz restaurace', () => {
  it('počítá objednávky k výdeji zvlášť pro každé stanoviště, bez násobení přílohami', () => {
    const { run, edit, s, b, draft } = setup();
    const selected = b.lines.map((l) => l.itemId);
    edit('send', { table: 'a', draft });
    const second = b.lines.slice(selected.length).map((l) => l.itemId);
    run('stage', { selected, stage: 'preparing' });
    expect(readyOrderCounts(s.tickets)).toEqual({ kitchen: 0, bar: 0 });
    run('stage', { selected, stage: 'ready' });
    expect(readyOrderCounts(s.tickets)).toEqual({ kitchen: 0, bar: 1 });
    for (const stage of ['preparing', 'ready']) run('stage', { selected: second, stage });
    const first = s.tickets![0];
    expect(readyOrderCounts(s.tickets)).toEqual({ kitchen: 0, bar: 2 });
    expect(
      readyOrderCounts([
        ...s.tickets!,
        { ...first, table: 'b' },
        { ...first, line: { ...first.line, station: 'kitchen' } },
      ]),
    ).toEqual({ kitchen: 1, bar: 3 });
    run('stage', { selected, stage: 'served' });
    expect(readyOrderCounts(s.tickets)).toEqual({ kitchen: 0, bar: 1 });
    run('stage', { selected: second, stage: 'served' });
    expect(readyOrderCounts(s.tickets)).toEqual({ kitchen: 0, bar: 0 });
  });

  it('ukládá lístek nezávisle na účtech a nepřepisuje souběžné úpravy', () => {
    const { run, s } = setup();
    const menuRules = { sections: ['Nápoje'], order: ['beer'], groups: [], dishes: {} };
    s.version++;
    run('menu', { version: 0, menuRules });
    expect(s.menuRules).toEqual(menuRules);
    expect(s.menuVersion).toBe(1);
    expect(s.bar).toEqual(['beer']);
    expect(s.wait).toBe(15);
    expect(() => run('menu', { version: 0, menuRules })).toThrow(/lístek/);
    run('config', { version: s.version, wait: 30, bar: [] });
    expect(s.menuRules).toEqual(menuRules);
    expect(s.menuVersion).toBe(1);
    run('config', { version: s.version, wait: 30, bar: [], menuRules });
    expect(s.menuVersion).toBe(2);
  });
  it('rozlišuje právo na lístek a na změny produktů v katalogu', () => {
    const { run, a } = setup();
    const input = { version: 0, menuRules: { sections: [], groups: [], dishes: {} } };
    a.permissions.restaurantSettings = false;
    expect(() => run('menu', input)).toThrow(/oprávnění/);
    a.permissions.restaurantSettings = true;
    a.permissions.catalogManage = false;
    expect(() =>
      run('menu', { ...input, categories: [{ id: 'beer', previous: '', category: 'Bar' }] }),
    ).toThrow(/oprávnění/);
    expect(() =>
      run('menu', {
        ...input,
        productEdit: {
          id: 'beer',
          previousName: 'Pivo',
          previousPrice: 59.9,
          name: 'Ležák',
          price: 60,
        },
      }),
    ).toThrow(/oprávnění/);
    expect(() => run('menu', input)).not.toThrow();
  });
  it('řadí položky podle lístku a nové doplní v českém abecedním pořadí', () => {
    const items = [
      { id: 'c', name: 'Čaj' },
      { id: 'b', name: 'Voda' },
      { id: 'a', name: 'Citronáda' },
    ];
    expect(items.sort(menuOrder()).map((m) => m.id)).toEqual(['a', 'c', 'b']);
    const rules = { sections: [], order: ['b', 'c'], groups: [], dishes: {} };
    expect(items.sort(menuOrder(rules)).map((m) => m.id)).toEqual(['b', 'c', 'a']);
  });
  it('při kolizi skupin pojmenuje položku i duplicitní doplněk', () => {
    const { run } = setup();
    const menuRules = {
      sections: [],
      groups: ['Sladké', 'Navíc'].map((name, i) => ({ id: 'g' + i, name, ids: ['extra'], min: 0, max: 1 })),
      dishes: { beer: { groups: ['g0', 'g1'], info: '', allergens: [] } },
    };
    expect(
      menuChoiceError(menuRules, [
        { id: 'beer', name: 'Pivo' },
        { id: 'extra', name: 'Sirup' },
      ]),
    ).toMatch(/Pivo.*Sirup.*Sladké.*Navíc/);
    expect(() => run('menu', { version: 0, menuRules })).toThrow(/více skupinách/);
  });
  it('enforces dish choices and timestamps payment requests', () => {
    const { run, edit, s, b, draft } = setup();
    run('config', {
      bar: s.bar,
      wait: 10,
      version: 1,
      menuRules: {
        sections: ['Nápoje'],
        groups: [{ id: 's', name: 'Sirup', ids: ['extra'], min: 1, max: 1 }],
        dishes: { beer: { groups: ['s'], info: '', allergens: [] } },
      },
    });
    for (const extras of [[], ['extra', 'extra']])
      expect(() => run('send', { table: 'a', draft: [{ ...draft[0], extras }] })).toThrow(/Sirup/);
    edit('send', { table: 'a', draft });
    expect(b.lines.at(-1)?.parentItemId).toBe(b.lines.at(-2)?.itemId);
    edit('paying');
    expect(b.payingAt).toBeGreaterThan(0);
    edit('paying');
    expect(b.payingAt).toBeUndefined();
  });

  it('měří samostatně čekání na výdej a platbu, po vydání už neupozorňuje', () => {
    const { b } = setup();
    const now = 100 * 60000;
    for (const l of b.lines) {
      l.at = now - 20 * 60000;
      l.changed = now - 60000;
    }
    expect(tableAttention([b], now, 15)[0].minutes).toBe(20);
    for (const l of b.lines) l.status = 'ready';
    b.paying = true;
    b.payingAt = now - 10000;
    expect(tableAttention([b], now, 15).map((r) => r.time)).toEqual(['1 min', '< 1 min']);
    for (const l of b.lines) l.status = 'served';
    b.paying = false;
    expect(tableAttention([b], now + 30 * 60000, 15)).toEqual([]);
  });
  it('správce QR má pouze nastavení restaurace', () => {
    const permissions = { ...ALL_PERMISSIONS_FALSE, restaurantQr: true };
    const opts = { isOwner: false, permissions, storeType: 'restaurant' as const };
    expect(canAccessStoreView('settings', opts)).toBe(true);
    expect(canAccessStoreView('pos', opts)).toBe(false);
    expect(canAccessStoreView('settings', { ...opts, storeType: 'bistro' })).toBe(false);
  });
  it('ke každému haléři zachová součet i množství', () => {
    const { b } = setup();
    for (let n = 1; n <= 6490; n++) {
      const { items, remaining } = split(b.lines, [], n);
      if (cents(items) !== n || cents(remaining) !== 6490 - n) throw Error(String(n));
    }
  });
  it('na bar posílá pouze novou dávku a odmítne zastaralou revizi', () => {
    const { b, s, edit, draft } = setup();
    edit('send', { table: 'a', draft });
    expect(s.tickets).toHaveLength(4);
    expect(b.lines.every((l) => l.station === 'bar')).toBe(true);
    expect(() => edit('send', { table: 'a', draft, revision: 1 })).toThrow();
  });
  it('označí položky jednoho bonu společně a zachová další objednávky', () => {
    const { run, edit, s, b, draft } = setup();
    const selected = b.lines.map((l) => l.itemId);
    edit('send', { table: 'a', draft });
    for (const stage of ['preparing', 'ready', 'served']) {
      run('stage', { selected, stage });
      expect(b.lines.map((l) => l.status)).toEqual([stage, stage, 'sent', 'sent']);
    }
    expect(s.tickets?.map((t) => t.line.itemId)).toEqual(b.lines.slice(2).map((l) => l.itemId));
  });
  it('při neplatném výběru nezmění ani první položku', () => {
    const { run, s, a, b } = setup();
    const selected = b.lines.map((l) => l.itemId);
    const advance = () => run('stage', { selected, stage: 'preparing' });
    a.permissions.restaurantBar = false;
    expect(advance).toThrow();
    a.permissions.restaurantBar = true;
    const second = s.tickets![1];
    second.line.station = 'kitchen';
    expect(advance).toThrow();
    second.line.station = 'bar';
    second.table = 'b';
    expect(advance).toThrow();
    second.table = 'a';
    second.line.round = 'other';
    expect(advance).toThrow();
    second.line.round = b.lines[0].round;
    run('stage', { item: selected[1], stage: 'preparing' });
    expect(advance).toThrow();
    expect(b.lines[0].status).toBe('sent');
    expect(s.tickets![0].line.status).toBe('sent');
  });
  it('chrání zámek i při souběhu s výdejem', () => {
    const { b, s, edit, run } = setup();
    edit('lock', { amount: 2000 });
    expect(cents(s.payments![b.lock!].remaining)).toBe(4490);
    expect(() => edit('lock')).toThrow();
    expect(() => edit('void', { reason: 'chyba' })).toThrow();
    run('stage', { item: b.lines[0].itemId, stage: 'preparing' });
    expect(b.lines[0].status).toBe('preparing');
    edit('unlock');
    expect(b.lock).toBeNull();
  });
  it('nedovolí přesun cizích účtů ani storno bez oprávnění', () => {
    const { a, edit } = setup();
    a.actorUid = 'v';
    a.permissions.restaurantOthers = false;
    expect(() => edit('move', { table: 'b' })).toThrow();
    a.permissions.restaurantOthers = true;
    a.permissions.restaurantVoid = false;
    expect(() => edit('void', { reason: 'chyba' })).toThrow();
  });
  it('zachová doplňky, otevřený stůl i bon', () => {
    const { s, b, edit, draft } = setup();
    edit('send', { table: 'a', draft });
    edit('move', { table: 'b', selected: [b.lines[0].itemId] });
    expect(s.bills.map((x) => cents(x.lines))).toEqual([6490, 6490]);
    expect(s.tickets?.filter((t) => t.table === 'b')).toHaveLength(2);
    expect(() => edit('publish', { rooms: [], version: 1 })).toThrow();
  });
  it('přístup kuchyně je omezen na restauraci', () => {
    const permissions = { ...ALL_PERMISSIONS_FALSE, restaurantKitchen: true };
    for (const storeType of ['restaurant', 'bistro', 'prodejna'] as const)
      expect(canAccessStoreView('pos', { isOwner: false, permissions, storeType })).toBe(
        storeType === 'restaurant',
      );
  });
});
