import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Arrows, Dialog, action, input, link, muted, check, normalize, type EditorProps } from './controls';

export function Sections({ rules, menu, save, close, sections }: EditorProps & { sections: string[] }) {
  const [rows, setRows] = useState(() => sections.map((name) => ({ key: name, original: name, name })));
  const names = rows.map((r) => r.name.trim());
  const categories: Record<string, string> = {};
  for (const item of menu) {
    if (!item.category) continue;
    const name = rows.find((r) => r.original === item.category)?.name.trim() ?? '';
    if (name !== item.category) categories[item.id] = name;
  }
  const invalid = names.some((n) => !n)
    ? 'Doplňte název sekce.'
    : new Set(names.map((n) => n.toLowerCase())).size !== names.length
      ? 'Každá sekce musí mít jiný název.'
      : '';
  return (
    <Dialog
      title="Sekce jídelního lístku"
      close={close}
      invalid={invalid}
      submit={() => save({ rules: { ...rules, sections: names }, categories })}
    >
      <p className={muted}>
        Šipkami změníte pořadí pro obsluhu i hosty. Prázdné sekce se v nabídce nezobrazí.
      </p>
      <div className="space-y-2">
        {rows.map((row, i) => {
          const count = menu.filter((m) => m.category === row.original && !!row.original).length;
          return (
            <div className="flex items-center gap-1" key={row.key}>
              <Arrows list={rows} index={i} name={row.name || 'Nová sekce'} update={setRows} />
              <input
                aria-label={'Název sekce ' + (i + 1)}
                required
                maxLength={100}
                className={input}
                placeholder="Např. Denní menu"
                value={row.name}
                onChange={(e) => setRows(rows.map((r) => (r === row ? { ...r, name: e.target.value } : r)))}
              />
              <button
                type="button"
                aria-label={'Odebrat sekci ' + row.name}
                className={action + ' text-red-600 dark:text-red-400'}
                onClick={() => {
                  if (
                    !count ||
                    confirm(
                      'Odebrat sekci „' +
                        row.name +
                        '“? Položky (' +
                        count +
                        ') zůstanou v nabídce bez sekce.',
                    )
                  )
                    setRows(rows.filter((r) => r !== row));
                }}
              >
                <Trash2 size={17} />
              </button>
            </div>
          );
        })}
        <button
          className={link}
          type="button"
          disabled={rows.length >= 100}
          onClick={(e) => {
            const button = e.currentTarget;
            setRows([...rows, { key: crypto.randomUUID(), original: '', name: '' }]);
            requestAnimationFrame(() => button.previousElementSibling?.querySelector('input')?.focus());
          }}
        >
          <Plus size={16} />
          Přidat sekci
        </button>
      </div>
      <p className={muted}>
        Sekce odpovídají kategoriím v katalogu. Po přejmenování nebo odstranění zkontrolujte pravidla
        věrnostního programu.
      </p>
    </Dialog>
  );
}

export function Arrange({
  rules,
  menu,
  save,
  close,
  sections,
  category,
}: EditorProps & { sections: string[]; category: string }) {
  const [items, setItems] = useState(() => menu.filter((m) => !m.isExtra && m.category === category));
  const [categories, assign] = useState<Record<string, string>>({});
  const [query, search] = useState('');
  const others = menu.filter((m) => !m.isExtra && m.category !== category);
  const matches = others.filter((m) => normalize(m.name + ' ' + m.category).includes(normalize(query)));
  return (
    <Dialog
      title={category || 'Bez sekce'}
      close={close}
      submit={() => {
        const order = [...items, ...others.filter((m) => categories[m.id] === category)].map((m) => m.id);
        const rest = (rules.order ?? []).filter((id) => !order.includes(id));
        return save({ rules: { ...rules, order: [...rest, ...order] }, categories });
      }}
    >
      {others.length > 0 && (
        <details open={!items.length} className="rounded-xl border border-gray-200 px-3 dark:border-gray-600">
          <summary className="cursor-pointer py-3 font-medium">Přesunout sem položky z jiných sekcí</summary>
          <input
            type="search"
            className={input}
            aria-label="Hledat v ostatních sekcích"
            placeholder="Hledat položku nebo sekci"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <div className="my-2 max-h-60 overflow-auto">
            {matches.map((m) => (
              <label key={m.id} className="flex min-h-11 cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  className={check}
                  checked={categories[m.id] === category}
                  onChange={(e) =>
                    assign({ ...categories, [m.id]: e.target.checked ? category : m.category })
                  }
                />
                <span className="min-w-0 flex-1 break-words">{m.name}</span>
                <span className={muted}>{m.category || 'Bez sekce'}</span>
              </label>
            ))}
            {!matches.length && <p className={muted}>Žádná odpovídající položka.</p>}
          </div>
        </details>
      )}
      <p className={muted}>
        {!!items.length && 'Šipkami seřaďte položky. '}Změna sekce se projeví i v katalogu.
      </p>
      <div className="divide-y dark:divide-gray-700">
        {items.map((m, i) => (
          <div
            key={m.id}
            className="grid grid-cols-[auto_1fr] items-center gap-x-2 py-2 sm:grid-cols-[auto_1fr_40%]"
          >
            <Arrows list={items} index={i} name={m.name} update={setItems} />
            <span className="min-w-0 break-words font-medium">{m.name}</span>
            <select
              className={input + ' col-start-2 sm:col-start-3'}
              aria-label={'Sekce pro ' + m.name}
              value={categories[m.id] ?? m.category}
              onChange={(e) => assign({ ...categories, [m.id]: e.target.value })}
            >
              <option value="">Bez sekce</option>
              {sections.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
