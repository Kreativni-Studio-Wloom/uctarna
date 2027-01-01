import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { OptionGroup } from '@/lib/restaurant/menu';
import { Dialog, action, check, input, money, muted, normalize, toggle, type EditorProps } from './controls';

export const limits = (g: OptionGroup) =>
  g.min === g.max
    ? 'Povinně ' + g.min + ' ks'
    : g.min
      ? g.min + ' až ' + g.max + ' ks'
      : 'Volitelně, max. ' + g.max + ' ks';

export default function GroupEditor({
  initial,
  rules,
  menu,
  save,
  close,
}: EditorProps & { initial: OptionGroup }) {
  const [group, set] = useState(initial);
  const [remove, setRemove] = useState(false);
  const [search, query] = useState('');
  const [assigned, assign] = useState(() =>
    Object.keys(rules.dishes).filter((id) => rules.dishes[id].groups.includes(initial.id)),
  );
  const exists = rules.groups.some((g) => g.id === initial.id);
  const extras = menu.filter((m) => m.isExtra);
  const available = group.ids.filter((id) => extras.some((m) => m.id === id));
  const missing = group.ids.length - available.length;
  const invalid = remove
    ? ''
    : !group.name.trim()
      ? 'Zadejte název skupiny.'
      : rules.groups.some(
            (g) => g.id !== group.id && g.name.toLowerCase() === group.name.trim().toLowerCase(),
          )
        ? 'Skupina s tímto názvem už existuje.'
        : group.min > group.max
          ? 'Minimum nesmí překročit maximum.'
          : group.min && !available.length
            ? 'Pro povinnou skupinu vyberte alespoň jeden doplněk.'
            : '';
  function submit() {
    const groups = remove
      ? rules.groups.filter((g) => g.id !== group.id)
      : exists
        ? rules.groups.map((g) => (g.id === group.id ? group : g))
        : [...rules.groups, group];
    const dishes = { ...rules.dishes };
    for (const id of new Set([...assigned, ...Object.keys(dishes)])) {
      const dish = dishes[id] ?? { info: '', allergens: [], groups: [] };
      const next = !remove && assigned.includes(id);
      if (next !== dish.groups.includes(group.id))
        dishes[id] = { ...dish, allExtras: false, groups: toggle(dish.groups, group.id) };
    }
    return save({ rules: { ...rules, groups, dishes } });
  }
  return (
    <Dialog
      title={remove ? 'Odebrat skupinu?' : exists ? 'Upravit skupinu' : 'Nová skupina doplňků'}
      close={close}
      invalid={invalid}
      submit={submit}
      label={remove ? 'Odebrat skupinu' : 'Uložit skupinu'}
    >
      {remove ? (
        <p>Skupina „{initial.name}“ se odebere ze všech jídel. Samotné doplňky v katalogu zůstanou.</p>
      ) : (
        <>
          <label className="block font-medium">
            Název skupiny
            <input
              required
              maxLength={100}
              className={input + ' mt-1'}
              placeholder="Např. Přílohy"
              value={group.name}
              onChange={(e) => set({ ...group, name: e.target.value })}
            />
          </label>
          <section>
            <h3 className="mb-2 font-semibold">Kolik kusů si může host vybrat?</h3>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  [0, 1, 'Jednu možnost nebo žádnou'],
                  [1, 1, 'Právě jednu'],
                  [0, 3, 'Až tři'],
                ] as const
              ).map(([min, max, text]) => (
                <button
                  type="button"
                  className={
                    action +
                    ' bg-gray-100 aria-pressed:bg-brand-600 aria-pressed:text-white dark:bg-gray-700 dark:aria-pressed:bg-brand-600'
                  }
                  key={text}
                  aria-pressed={group.min === min && group.max === max}
                  onClick={() => set({ ...group, min, max })}
                >
                  {text}
                </button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {(['min', 'max'] as const).map((k) => (
                <label key={k}>
                  {k === 'min' ? 'Nejméně' : 'Nejvíce'}
                  <select
                    className={input + ' mt-1'}
                    value={group[k]}
                    onChange={(e) => set({ ...group, [k]: Number(e.target.value) })}
                  >
                    {Array.from({ length: 16 }, (_, i) => i)
                      .slice(k === 'min' ? 0 : 1)
                      .map((n) => (
                        <option key={n} value={n}>
                          {n || '0 · nepovinné'}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
            </div>
          </section>
          <section>
            <h3 className="font-semibold">Doplňky ve skupině · {available.length}</h3>
            {extras.length > 0 ? (
              <div className="mt-2 grid max-h-60 overflow-auto sm:grid-cols-2 sm:gap-x-5">
                {extras.map((m) => (
                  <label key={m.id} className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className={check}
                      checked={group.ids.includes(m.id)}
                      onChange={() => set({ ...group, ids: toggle(group.ids, m.id) })}
                    />
                    <span className="min-w-0 flex-1 break-words">{m.name}</span>
                    <span className={muted + ' whitespace-nowrap'}>
                      {m.price ? money(m.price) : 'v ceně'}
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <p className={muted}>Nejprve přidejte doplňky do katalogu.</p>
            )}
            {!!missing && (
              <button
                className={action + ' text-red-600'}
                type="button"
                onClick={() => set({ ...group, ids: available })}
              >
                Odebrat nedostupné doplňky ({missing})
              </button>
            )}
          </section>
          <details>
            <summary className="cursor-pointer py-2 font-semibold">
              Nabízet u položek · {assigned.length}
            </summary>
            <p className={muted}>
              U položek se všemi doplňky nahradí výběr původní nabídku touto skupinou. Další skupiny můžete
              přidat v detailu položky.
            </p>
            <input
              aria-label="Hledat položku"
              className={input + ' my-2'}
              type="search"
              value={search}
              placeholder="Hledat položku nebo sekci"
              onChange={(e) => query(e.target.value)}
            />
            <div className="max-h-60 overflow-auto">
              {menu
                .filter((m) => !m.isExtra && normalize(m.name + ' ' + m.category).includes(normalize(search)))
                .map((m) => (
                  <label key={m.id} className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className={check}
                      checked={assigned.includes(m.id)}
                      onChange={() => assign(toggle(assigned, m.id))}
                    />
                    {m.name}
                    <span className={muted}>{m.category}</span>
                  </label>
                ))}
            </div>
          </details>
          {exists && (
            <button
              type="button"
              className={action + ' text-red-600 dark:text-red-400'}
              onClick={() => setRemove(true)}
            >
              <Trash2 size={16} />
              Odebrat skupinu
            </button>
          )}
        </>
      )}
    </Dialog>
  );
}
