'use client';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Check,
  ChevronRight,
  Layers,
  List,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import { useStoreAccess } from '@/contexts/StoreContext';
import { notifyStoreProductsChanged } from '@/lib/employees/storeDataClient';
import {
  defaultMenu,
  menuChoiceError,
  menuOrder,
  optionsFor,
  type MenuRules,
  type OptionGroup,
} from '@/lib/restaurant/menu';
import type { MenuItem } from '@/lib/restaurant/model';
import { useRestaurantRequest } from './useRestaurantRequest';
import { Arrange, Sections } from './menu/Sections';
import GroupEditor, { limits } from './menu/GroupEditor';
import ItemEditor from './menu/ItemEditor';
import {
  card,
  input,
  link,
  money,
  muted,
  normalize,
  primary,
  secondary,
  type Changes,
} from './menu/controls';

type Snapshot = { menu: MenuItem[]; rules: MenuRules; version: number };
type Editor =
  | { kind: 'item'; item: MenuItem }
  | { kind: 'sections' }
  | { kind: 'arrange'; category: string }
  | { kind: 'group'; group: OptionGroup };
type Props = { createdId?: string; onAdd?: (kind: 'product' | 'extra', category: string) => void };

export default function MenuSettings({ createdId, onAdd }: Props) {
  const { storeId, permissions } = useStoreAccess()!;
  const canEdit = permissions.catalogManage;
  const request = useRestaurantRequest();
  const [data, setData] = useState<Snapshot>();
  const openedId = useRef<string>();
  const [reload, refresh] = useState(0);
  const [error, fail] = useState('');
  const [notice, announce] = useState('');
  const [page, show] = useState<'items' | 'extras' | 'groups'>('items');
  const [category, filter] = useState<string | null>(null);
  const [query, search] = useState('');
  const [editor, edit] = useState<Editor>();

  useEffect(() => {
    let active = true;
    fail('');
    setData(undefined);
    request('menuRead')
      .then((r: Snapshot) => {
        if (!active) return;
        setData({ ...r, rules: r.rules ?? defaultMenu });
        const item = createdId !== openedId.current && r.menu.find((m) => m.id === createdId);
        if (item) {
          openedId.current = item.id;
          show(item.isExtra ? 'extras' : 'items');
          filter(item.isExtra ? null : item.category);
          search('');
          edit({ kind: 'item', item });
        }
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, [request, createdId, reload]);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => announce(''), 3500);
    return () => clearTimeout(timeout);
  }, [notice]);

  if (error)
    return (
      <div role="alert" className={card + ' flex flex-wrap items-center justify-between gap-3 p-4'}>
        {error}
        <button className={secondary} onClick={() => refresh((n) => n + 1)}>
          Zkusit znovu
        </button>
      </div>
    );
  if (!data)
    return (
      <div role="status" className={card + ' p-6 text-sm'}>
        Načítám jídelní lístek…
      </div>
    );

  const { rules, version } = data;
  const menu = data.menu.slice().sort(menuOrder(rules));
  const items = menu.filter((m) => !m.isExtra);
  const extras = menu.filter((m) => m.isExtra).sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  const sections = [...new Set([...rules.sections, ...menu.map((m) => m.category).filter(Boolean)])];
  const sectionList = [...sections, ...(items.some((m) => !m.category) ? [''] : [])];
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  const current = category !== null && sectionList.includes(category) ? category : null;
  const inGroups = page === 'groups';
  const inExtras = page === 'extras';
  const term = normalize(query);
  const matches = (m: MenuItem) =>
    normalize(m.name + ' ' + m.category + ' ' + (rules.dishes[m.id]?.info ?? '')).includes(term);
  const visible = inExtras
    ? [{ name: 'Doplňky', rows: extras.filter(matches) }]
    : sectionList
        .filter((s) => current === null || current === s)
        .map((s) => ({ name: s, rows: items.filter((m) => m.category === s && matches(m)) }))
        .filter((s) => s.rows.length);
  const groups = rules.groups.filter((g) =>
    normalize(
      g.name +
        ' ' +
        extras
          .filter((e) => g.ids.includes(e.id))
          .map((e) => e.name)
          .join(' '),
    ).includes(term),
  );
  const close = () => edit(undefined);
  const save = async ({ rules: next, categories = {}, product }: Changes) => {
    const updates = menu
      .filter((m) => categories[m.id] !== undefined && categories[m.id] !== m.category)
      .map((m) => ({ id: m.id, previous: m.category, category: categories[m.id] }));
    const conflict = menuChoiceError(next, menu);
    if (conflict) throw Error(conflict);
    if (updates.length > 400) throw Error('Najednou lze přesunout nejvýše 400 položek.');
    const original = menu.find((m) => m.id === product?.id);
    const productEdit =
      product && original && (original.price !== product.price || original.name !== product.name)
        ? {
            id: product.id,
            name: product.name,
            price: product.price,
            previousName: original.name,
            previousPrice: original.price,
          }
        : undefined;
    await request('menu', { version, menuRules: next, categories: updates, productEdit });
    if (productEdit || updates.length) notifyStoreProductsChanged(storeId);
    setData({
      rules: next,
      version: version + 1,
      menu: menu.map((m) =>
        m.id === product?.id ? product : { ...m, category: categories[m.id] ?? m.category },
      ),
    });
    if (editor?.kind === 'sections') filter(null);
    if (product && !product.isExtra && current !== null) filter(product.category);
    close();
    announce('Změny jsou uložené.');
  };
  const shared = { rules, menu, save, close };
  const go = (next: typeof page, section: string | null = null) => {
    show(next);
    filter(section);
    search('');
  };
  const add = () =>
    inGroups
      ? edit({ kind: 'group', group: { id: crypto.randomUUID(), name: '', min: 0, max: 1, ids: [] } })
      : onAdd?.(inExtras ? 'extra' : 'product', inExtras ? '' : (current ?? ''));
  const choices = [
    { name: 'Všechny položky', value: null, count: items.length },
    ...sectionList.map((value) => ({ name: value || 'Bez sekce', value, count: counts.get(value) ?? 0 })),
  ];
  const manageSections = canEdit && (
    <button className={link} onClick={() => edit({ kind: 'sections' })}>
      <List size={17} />
      Upravit sekce
    </button>
  );
  const navClass =
    'flex min-h-11 items-center justify-center gap-2 rounded-lg px-1 text-left text-sm md:justify-start md:px-3 hover:bg-gray-50 aria-pressed:bg-brand-50 aria-pressed:font-semibold aria-pressed:text-brand-700 dark:hover:bg-gray-700 dark:aria-pressed:bg-brand-900/40 dark:aria-pressed:text-brand-300';
  return (
    <div className="space-y-4 text-gray-900 dark:text-white">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold">
            Jídelní lístek
            <button
              className={muted + ' rounded-lg p-2 hover:bg-gray-100 dark:hover:bg-gray-700'}
              onClick={() => refresh((n) => n + 1)}
              title="Obnovit lístek"
              aria-label="Obnovit lístek"
            >
              <RefreshCw size={16} />
            </button>
          </h2>
          <p className={muted}>
            {inExtras
              ? 'U doplňků upravíte ceny, popisy i alergeny. K jídlům je přiřadíte přes skupiny.'
              : inGroups
                ? 'Změny skupiny se projeví u všech jídel, která ji nabízejí.'
                : 'Tady upravíte nabídku pro obsluhu. Co uvidí hosté, vyberete v nastavení QR.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {notice && (
            <span
              role="status"
              className="flex items-center gap-1 text-sm text-green-700 dark:text-green-400"
            >
              <Check size={16} />
              {notice}
            </span>
          )}
          {(inGroups || (canEdit && onAdd)) && (
            <button className={primary} onClick={add} disabled={inGroups && rules.groups.length >= 60}>
              <Plus size={18} />
              {inGroups ? 'Nová skupina' : inExtras ? 'Nový doplněk' : 'Nová položka'}
            </button>
          )}
        </div>
      </div>
      <div className="grid items-start gap-4 md:grid-cols-[14rem_minmax(0,1fr)] lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside
          className={
            card + ' min-w-0 p-2 md:sticky md:top-[132px] md:max-h-[calc(100dvh-150px)] md:overflow-auto'
          }
        >
          <div className="grid grid-cols-3 items-center gap-1 md:grid-cols-1">
            <button
              className={navClass + ' md:hidden'}
              aria-pressed={page === 'items'}
              onClick={() => go('items')}
            >
              <UtensilsCrossed className="hidden sm:block" size={16} />
              Položky
            </button>
            <div className="hidden md:block">
              <div className="flex items-center justify-between px-3 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Sekce
              </div>
              {choices.map(({ name, value, count }) => (
                <button
                  key={JSON.stringify(value)}
                  className={navClass + ' w-full md:justify-between'}
                  aria-pressed={page === 'items' && current === value}
                  onClick={() => go('items', value)}
                >
                  <span className="min-w-0 break-words">{name}</span>
                  <span className="text-xs tabular-nums opacity-75">{count}</span>
                </button>
              ))}
              {manageSections}
              <hr className="my-2 dark:border-gray-700" />
            </div>
            <button className={navClass} aria-pressed={inExtras} onClick={() => go('extras')}>
              <Sparkles className="hidden sm:block" size={16} />
              Doplňky<span className="ml-auto hidden text-xs md:block">{extras.length}</span>
            </button>
            <button className={navClass} aria-pressed={inGroups} onClick={() => go('groups')}>
              <Layers className="hidden sm:block" size={16} />
              <span>
                Skupiny<span className="hidden md:inline"> doplňků</span>
              </span>
              <span className="ml-auto hidden text-xs md:block">{rules.groups.length}</span>
            </button>
          </div>
          {page === 'items' && (
            <div className="mt-2 flex items-center md:hidden">
              <select
                aria-label="Zobrazit sekci"
                className={input + ' flex-1'}
                value={choices.findIndex((c) => c.value === current)}
                onChange={(e) => go('items', choices[Number(e.target.value)].value)}
              >
                {choices.map(({ name, count }, i) => (
                  <option key={i} value={i}>
                    {name} ({count})
                  </option>
                ))}
              </select>
              {manageSections}
            </div>
          )}
        </aside>
        <div className="min-w-0 space-y-3">
          <div className="relative">
            <Search size={18} className="absolute left-3 top-3 text-gray-400" />
            <input
              type="search"
              aria-label="Hledat v lístku"
              placeholder={
                inGroups
                  ? 'Hledat skupinu nebo doplněk'
                  : inExtras
                    ? 'Hledat doplněk'
                    : 'Hledat jídlo, nápoj nebo sekci'
              }
              className={input + ' pl-10'}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          {inGroups ? (
            <section className={card + ' divide-y divide-gray-100 dark:divide-gray-700'}>
              <div className="space-y-1 p-4">
                <h3 className="font-semibold">Skupiny doplňků</h3>
                <p className={muted}>
                  Spojte doplňky do skupiny, například Přílohy. Zvolte počet kusů a přiřaďte skupinu k jídlům.
                </p>
                {!extras.length && (
                  <button className={link} onClick={() => go('extras')}>
                    Přejít na doplňky <ChevronRight size={16} />
                  </button>
                )}
              </div>
              {groups.map((g) => (
                <button
                  key={g.id}
                  className="flex w-full items-center gap-3 p-4 text-left hover:bg-gray-50 dark:hover:bg-gray-700"
                  onClick={() => edit({ kind: 'group', group: g })}
                >
                  <span className="min-w-0 flex-1 break-words">
                    <span className="font-semibold">{g.name}</span>
                    <span className={muted + ' mt-1 block'}>
                      {extras
                        .filter((m) => g.ids.includes(m.id))
                        .map((m) => m.name)
                        .join(', ') || 'Bez doplňků'}
                    </span>
                    <span className="mt-1 block text-xs text-brand-700 dark:text-brand-300">
                      {limits(g)} · Přiřazení (
                      {items.filter((m) => rules.dishes[m.id]?.groups.includes(g.id)).length})
                    </span>
                  </span>
                  <Pencil size={16} className="text-gray-400" />
                </button>
              ))}
            </section>
          ) : (
            visible.map(
              ({ name, rows }) =>
                rows.length > 0 && (
                  <section key={name} className={card + ' overflow-hidden'}>
                    <header className="flex min-h-12 items-center justify-between gap-2 border-b border-gray-100 bg-gray-50/70 px-4 dark:border-gray-700 dark:bg-gray-900/30">
                      <h3 className="min-w-0 break-words font-semibold">
                        {name || 'Bez sekce'} <span className={muted}>· {rows.length}</span>
                      </h3>
                      {canEdit && !inExtras && !term && (
                        <button
                          className={link + ' shrink-0 !px-1'}
                          onClick={() => edit({ kind: 'arrange', category: name })}
                        >
                          <ArrowDownUp size={16} />
                          Uspořádat
                        </button>
                      )}
                    </header>
                    <div className="divide-y divide-gray-100 dark:divide-gray-700">
                      {rows.map((item) => {
                        const dish = rules.dishes[item.id];
                        const selected = optionsFor(rules, item.id);
                        return (
                          <button
                            key={item.id}
                            className="group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-brand-50/50 dark:hover:bg-gray-700 sm:gap-6"
                            onClick={() => edit({ kind: 'item', item })}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block break-words font-medium">{item.name}</span>
                              {dish?.info && <span className={muted + ' block truncate'}>{dish.info}</span>}
                              <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                                {!inExtras && (
                                  <span className="text-brand-700 dark:text-brand-300">
                                    {selected === undefined
                                      ? extras.length
                                        ? 'Všechny doplňky'
                                        : 'Zatím bez doplňků'
                                      : selected.map((g) => g.name).join(' · ') || 'Bez doplňků'}
                                  </span>
                                )}
                                {!!dish?.allergens.length && (
                                  <span className="text-gray-500 dark:text-gray-400">
                                    Alergeny {dish.allergens.join(', ')}
                                  </span>
                                )}
                              </span>
                            </span>
                            <span className="whitespace-nowrap text-sm font-semibold tabular-nums">
                              {money(item.price)}
                            </span>
                            <Pencil size={16} className="text-gray-400 group-hover:text-brand-600" />
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ),
            )
          )}
          {(inGroups ? !groups.length : !visible.some((s) => s.rows.length)) && (
            <div className={card + ' p-8 text-center'}>
              <p className="font-medium">
                {term
                  ? 'Nic jsme nenašli.'
                  : inGroups
                    ? 'Zatím tu nejsou skupiny.'
                    : inExtras
                      ? 'Zatím tu nejsou doplňky.'
                      : current !== null
                        ? 'Tato sekce je zatím prázdná.'
                        : 'Lístek je zatím prázdný.'}
              </p>
              {term ? (
                <button className={link} onClick={() => search('')}>
                  Zrušit hledání
                </button>
              ) : page === 'items' && current !== null && !!items.length ? (
                canEdit ? (
                  <button className={link} onClick={() => edit({ kind: 'arrange', category: current })}>
                    Přesunout položky do této sekce
                  </button>
                ) : (
                  <button className={link} onClick={() => go('items')}>
                    Zobrazit všechny položky
                  </button>
                )
              ) : null}
            </div>
          )}
        </div>
      </div>
      {editor?.kind === 'sections' && <Sections {...shared} sections={sections} />}
      {editor?.kind === 'arrange' && <Arrange {...shared} sections={sections} category={editor.category} />}
      {editor?.kind === 'group' && <GroupEditor {...shared} initial={editor.group} />}
      {editor?.kind === 'item' && <ItemEditor {...shared} sections={sections} initial={editor.item} />}
    </div>
  );
}
