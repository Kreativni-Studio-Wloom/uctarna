import { useState } from 'react';
import { Eye } from 'lucide-react';
import { allergens, optionsFor, type Dish } from '@/lib/restaurant/menu';
import type { MenuItem } from '@/lib/restaurant/model';
import { useStorePermission } from '@/contexts/StoreContext';
import DishOptions from '../DishOptions';
import { limits } from './GroupEditor';
import { Dialog, check, input, link, muted, toggle, type EditorProps } from './controls';

export default function ItemEditor({
  initial,
  menu,
  rules,
  save,
  close,
  sections,
}: EditorProps & { initial: MenuItem; sections: string[] }) {
  const canEdit = useStorePermission('catalogManage');
  const [name, rename] = useState(initial.name);
  const [price, setPrice] = useState(String(initial.price));
  const [category, move] = useState(initial.category);
  const [dish, set] = useState<Dish>(
    rules.dishes[initial.id] ?? { info: '', allergens: [], groups: [], allExtras: true },
  );
  const [mode, select] = useState(dish.allExtras ? 'all' : dish.groups.length ? 'groups' : 'none');
  const [preview, show] = useState(false);
  const product = canEdit ? { ...initial, name: name.trim(), price: Number(price), category } : initial;
  const next = {
    ...dish,
    allExtras: mode === 'all',
    groups: mode === 'groups' ? dish.groups : [],
    info: dish.info.trim(),
  };
  const updated = { ...rules, dishes: { ...rules.dishes, [initial.id]: next } };
  const extras = menu.filter((m) => m.isExtra).map((m) => ({ ...m, ...rules.dishes[m.id] }));
  const invalid = !product.name
    ? 'Zadejte název položky.'
    : mode === 'groups' && !next.groups.length
      ? 'Vyberte alespoň jednu skupinu doplňků.'
      : '';
  return (
    <>
      <Dialog
        title={initial.name}
        close={close}
        invalid={invalid}
        submit={() => save({ rules: updated, product, categories: { [product.id]: category } })}
        extra={
          !initial.isExtra && (
            <button type="button" className={link} onClick={() => show(true)}>
              <Eye size={16} />
              Náhled
            </button>
          )
        }
      >
        <div className="grid grid-cols-[1fr_7rem] gap-3 font-medium">
          <label className="min-w-0">
            Název
            <input
              className={input + ' mt-1'}
              required
              disabled={!canEdit}
              maxLength={200}
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          <label>
            Cena (Kč)
            <input
              className={input + ' mt-1'}
              required
              type="number"
              step="0.01"
              min={0}
              max={9999999.99}
              disabled={!canEdit}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
          <label className="col-span-2">
            Sekce
            <select
              className={input + ' mt-1'}
              disabled={!canEdit}
              value={category}
              onChange={(e) => move(e.target.value)}
            >
              <option value="">Bez sekce</option>
              {sections.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <p className={muted + ' col-span-2'}>
            {canEdit
              ? 'Název, cena a sekce se změní také v katalogu.'
              : 'Název, cenu a sekci může upravit správce katalogu.'}
          </p>
        </div>
        <label className="block font-medium">
          Popis pro obsluhu a hosty
          <textarea
            className={input + ' mt-1 block'}
            rows={2}
            placeholder="Složení, velikost porce, způsob přípravy…"
            maxLength={300}
            value={dish.info}
            onChange={(e) => set({ ...dish, info: e.target.value })}
          />
        </label>
        <details className="border-y border-gray-200 dark:border-gray-700">
          <summary className="cursor-pointer py-3 font-medium">
            Alergeny <span className={muted}>· {dish.allergens.join(', ') || 'neuvedeny'}</span>
          </summary>
          <div className="grid gap-x-4 pb-3 sm:grid-cols-2">
            {allergens.map((a, i) => (
              <label key={a} className="flex min-h-11 cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  className={check}
                  checked={dish.allergens.includes(i + 1)}
                  onChange={() =>
                    set({ ...dish, allergens: toggle(dish.allergens, i + 1).sort((a, b) => a - b) })
                  }
                />
                {i + 1} · {a}
              </label>
            ))}
          </div>
        </details>
        {!initial.isExtra && (
          <section>
            <h3 className="mb-2 font-semibold">Co nabídnout k položce?</h3>
            <div className="flex flex-wrap gap-2">
              {[
                ['none', 'Bez doplňků'],
                ['all', 'Všechny doplňky'],
                ['groups', 'Vybrané skupiny'],
              ].map(([key, title]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={mode === key}
                  className="min-h-11 rounded-lg bg-gray-100 px-3 font-medium aria-pressed:bg-brand-600 aria-pressed:text-white dark:bg-gray-700 dark:aria-pressed:bg-brand-600"
                  onClick={() => select(key)}
                >
                  {title}
                </button>
              ))}
            </div>
            {mode === 'groups' && (
              <div className="mt-3 space-y-1">
                {rules.groups.map((g) => (
                  <label key={g.id} className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      className={check}
                      checked={dish.groups.includes(g.id)}
                      onChange={() => set({ ...dish, groups: toggle(dish.groups, g.id) })}
                    />
                    <span className="min-w-0 flex-1 break-words font-medium">
                      {g.name}
                      <span className={muted + ' block'}>
                        {extras
                          .filter((m) => g.ids.includes(m.id))
                          .map((m) => m.name)
                          .join(', ') || 'Prázdná skupina'}
                      </span>
                    </span>
                    <span className={muted}>{limits(g)}</span>
                  </label>
                ))}
                <p className={muted}>Skupiny upravíte v části Skupiny doplňků.</p>
              </div>
            )}
          </section>
        )}
      </Dialog>
      {preview && (
        <DishOptions
          preview
          item={{ ...product, ...next }}
          extras={extras}
          groups={optionsFor(updated, initial.id)}
          close={() => show(false)}
          confirm={() => show(false)}
        />
      )}
    </>
  );
}
