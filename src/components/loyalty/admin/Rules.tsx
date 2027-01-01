'use client';

import React, { useMemo, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { useStore } from '@/contexts/StoreContext';
import { Switch } from '@/components/eet/Switch';
import { configSchema, formatBalance, unitLabel, type Effect, type ProgramConfig, type Reward, type Rule, type Tier } from '@/lib/loyalty/config';
import { describeEffect, describeRule, evaluate, hasSlots } from '@/lib/loyalty/engine';
import { kc, localId, useAdmin } from './data';
import { effect, slot, SlotsEditor } from './Slots';
import { Btn, Check, Color, Dialog, Empty, Field, inputClass, mutedClass, Num, Pick, ScopePicker, Section, Seg, Text, Toggle, useTask } from './ui';

const EFFECTS: { id: Effect['type']; label: string }[] = [
  { id: 'percent', label: 'sleva v %' }, { id: 'amount', label: 'sleva v Kč' }, { id: 'product', label: 'produkt zdarma' }, { id: 'cheapest', label: 'nejlevnější položka zdarma' }, { id: 'priciest', label: 'nejdražší položka zdarma' },
];
export const newRule = (p: Partial<Rule> = {}): Rule => ({
  steps: [],
  id: localId('r'), name: '10. nákup zdarma', active: true, everyN: 10, repeat: true, effect: effect({}), scope: { productIds: [], categories: [] }, counts: { type: 'receipts', minAmount: 0, productIds: [], categories: [] },
  validFrom: null, validTo: null, days: [], hours: null, storeIds: [], tierIds: [], priority: 10, stackable: true, ...p,
});
const PRESETS: { label: string; make: () => Rule }[] = [
  { label: '10. nákup zdarma', make: () => newRule() },
  { label: '5. nákup za polovic', make: () => newRule({ name: '5. nákup za polovic', everyN: 5, effect: effect({ value: 50 }) }) },
  { label: '5. za polovic, 10. zdarma', make: () => newRule({ name: '10. nákup zdarma', steps: [slot(5, 50)] }) },
  { label: 'Každá 10. káva zdarma', make: () => newRule({ name: '10. káva zdarma', counts: { type: 'items', minAmount: 0, productIds: [], categories: [] } }) },
  { label: 'První nákup se slevou', make: () => newRule({ name: 'Sleva na první nákup', everyN: 1, repeat: false, effect: effect({ value: 10 }) }) },
];

export function EffectFields({ value, onChange, path }: { value: Effect; onChange: (e: Effect) => void; path: string }) {
  const { catalog, loadCatalog } = useAdmin();
  const set = (p: Partial<Effect>) => onChange({ ...value, ...p });
  const free = value.type === 'product' || value.type === 'cheapest' || value.type === 'priciest' || (value.type === 'percent' && value.value === 100);
  React.useEffect(() => { if (value.type === 'product') loadCatalog(); }, [value.type, loadCatalog]);
  const products = useMemo(() => { const seen = new Set<string>(); return (catalog?.products ?? []).filter((p) => { const k = p.name.trim().toLowerCase(); return p.id === value.productId || (!seen.has(k) && !!seen.add(k)); }); }, [catalog, value.productId]);
  return (
    <div className="grid sm:grid-cols-2 gap-4">
      <Pick label="Co zákazník dostane" value={value.type} options={EFFECTS} onChange={(type) => set({ type, value: type === 'percent' ? 100 : type === 'amount' ? 50 : 0 })} />
      {value.type === 'percent' ? <Num label="Sleva" unit="%" min={1} max={100} int={false} value={value.value} onChange={(v) => set({ value: v ?? 0 })} path={`${path}.value`} hint="100 % = zdarma" /> : null}
      {value.type === 'amount' ? <Num label="Sleva" unit="Kč" int={false} value={value.value} onChange={(v) => set({ value: v ?? 0 })} path={`${path}.value`} /> : null}
      {value.type === 'product' ? (
        <Field label="Produkt" path={`${path}.productId`}>{(id) => (
          <select id={id} className={inputClass} value={value.productId ?? ''} onChange={(e) => { const p = products.find((x) => x.id === e.target.value); set({ productId: p?.id ?? null, productName: p?.name ?? '' }); }}>
            <option value="">{catalog ? 'Vyberte…' : 'Načítám katalog…'}</option>
            {value.productId && !products.some((p) => p.id === value.productId) ? <option value={value.productId}>{value.productName}</option> : null}
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}, {kc(p.price)}</option>)}
          </select>
        )}</Field>
      ) : null}
      {free || value.type === 'percent' ? <Num label="Nejvýš do" unit="Kč" empty={null} value={value.maxValue} onChange={(v) => set({ maxValue: v })} hint="Prázdné = bez stropu" /> : null}
    </div>
  );
}

const DAYS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];
function RuleDialog({ initial, isNew, onClose }: { initial: Rule; isNew: boolean; onClose: () => void }) {
  const { draft, change, stores, program } = useAdmin();
  const [r, setR] = useState(initial);
  const [touched, setTouched] = useState(!isNew);
  const [error, setError] = useState('');
  const set = (p: Partial<Rule>) => setR((x) => { const n = { ...x, ...p }; return touched || p.name !== undefined ? n : { ...n, name: describeRule(n).slice(0, 80) }; });
  const more = !!(r.validFrom || r.validTo || r.days.length || r.hours || r.storeIds.length || r.tierIds.length || r.counts.minAmount || !r.stackable || r.priority !== 10 || r.scope.productIds.length || r.scope.categories.length);
  const save = () => {
    const rules = isNew ? [...draft.rules, r] : draft.rules.map((x) => (x.id === r.id ? r : x));
    const c = configSchema.safeParse({ ...draft, rules });
    const mine = c.success ? null : c.error.issues.find((i) => i.path[0] === 'rules');
    if (mine) { setError(mine.message); return; }
    change((d) => ({ ...d, rules }));
    onClose();
  };
  return (
    <Dialog title={isNew ? 'Nová automatická sleva' : 'Automatická sleva'} onClose={onClose} wide
      footer={<>{!isNew ? <Btn tone="danger" className="mr-auto" onClick={() => { change((d) => ({ ...d, rules: d.rules.filter((x) => x.id !== r.id) })); onClose(); }}>Smazat</Btn> : null}<Btn onClick={onClose}>Zrušit</Btn><Btn tone="main" onClick={save}>{isNew ? 'Přidat' : 'Hotovo'}</Btn></>}>
      <p className="text-lg font-semibold">{describeRule(r)}</p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Pick inline label="Opakování" value={r.repeat ? 'every' : 'once'} onChange={(v) => set({ repeat: v === 'every' })} options={[{ id: 'every', label: 'Každý' }, { id: 'once', label: 'Jen jednou,' }]} />
        <Num inline label="Pořadí" min={1} max={1000} value={r.everyN} onChange={(v) => set({ everyN: v || 1, steps: r.steps.filter((x) => x.at < (v || 1)) })} unit="." />
        <Pick inline label="Co se počítá" value={r.counts.type} onChange={(type) => set({ counts: { ...r.counts, type, minAmount: 0 } })} options={[{ id: 'receipts', label: 'nákup' }, { id: 'items', label: 'kus vybraného zboží' }]} />
      </div>
      {r.counts.type === 'items' ? <Field label="Které zboží se počítá">{() => <ScopePicker empty="Vyberte produkty nebo kategorii" value={r.counts} onChange={(v) => set({ counts: { ...r.counts, ...v } })} />}</Field> : null}
      {r.everyN > 1 && r.everyN <= 50 ? (
        <SlotsEditor goal={r.everyN} keepLast items={r.counts.type === 'items'} slots={[...r.steps, { at: r.everyN, name: '', effect: r.effect }]} onChange={(all) => set({ steps: all.filter((x) => x.at < r.everyN), effect: all.find((x) => x.at === r.everyN)?.effect ?? r.effect })}>
          {(value, put) => <EffectFields value={value} onChange={put} path="rule.effect" />}
        </SlotsEditor>
      ) : <EffectFields value={r.effect} onChange={(e) => set({ effect: e })} path="rule.effect" />}
      <Text label="Název na účtence a kartě" value={r.name} maxLength={80} onChange={(name) => { setTouched(true); set({ name }); }} />
      <details open={more} className="border-t border-gray-200 dark:border-gray-700 pt-2">
        <summary className="min-h-[44px] flex items-center cursor-pointer text-sm font-medium">Kdy a kde platí</summary>
        <div className="space-y-5 pt-2">
          {r.counts.type === 'receipts' ? <Field label="Na co se sleva vztahuje">{() => <ScopePicker empty="Celý nákup" value={r.scope} onChange={(scope) => set({ scope })} />}</Field> : null}
          <div className="grid sm:grid-cols-3 gap-4">
            {r.counts.type === 'receipts' ? <Num label="Počítat nákupy od" unit="Kč" value={r.counts.minAmount} onChange={(v) => set({ counts: { ...r.counts, minAmount: v ?? 0 } })} /> : null}
            <Text type="date" label="Platí od" value={r.validFrom ?? ''} onChange={(v) => set({ validFrom: v || null })} />
            <Text type="date" label="Platí do" value={r.validTo ?? ''} onChange={(v) => set({ validTo: v || null })} />
          </div>
          <Field label="Dny" hint="Nic nevybráno = každý den">{() => <div className="flex flex-wrap gap-1.5">{DAYS.map((d, i) => { const on = r.days.includes(i + 1); return <button key={d} type="button" aria-pressed={on} onClick={() => set({ days: on ? r.days.filter((x) => x !== i + 1) : [...r.days, i + 1].sort() })} className={`w-11 h-11 rounded-lg border text-sm ${on ? 'bg-brand-600 border-brand-600 text-white font-semibold' : 'border-gray-300 dark:border-gray-600'}`}>{d}</button>; })}</div>}</Field>
          <Toggle label="Jen v určité hodiny" checked={!!r.hours} onChange={(on) => set({ hours: on ? { from: '14:00', to: '16:00' } : null })}>
            {r.hours ? <div className="grid grid-cols-2 gap-4 max-w-xs"><Text type="time" label="Od" value={r.hours.from} onChange={(from) => set({ hours: { ...r.hours!, from } })} /><Text type="time" label="Do" value={r.hours.to} onChange={(to) => set({ hours: { ...r.hours!, to } })} /></div> : null}
          </Toggle>
          {program.storeIds.length > 1 ? <Field label="Prodejny" hint="Nic nevybráno = všechny">{() => <div className="flex flex-wrap gap-x-5">{stores.filter((s) => program.storeIds.includes(s.id)).map((s) => <Check key={s.id} label={s.name} checked={r.storeIds.includes(s.id)} onChange={(on) => set({ storeIds: on ? [...r.storeIds, s.id] : r.storeIds.filter((x) => x !== s.id) })} />)}</div>}</Field> : null}
          {draft.tiers.length ? <Field label="Úrovně" hint="Nic nevybráno = všechny">{() => <div className="flex flex-wrap gap-x-5">{draft.tiers.map((t) => <Check key={t.id} label={t.name} checked={r.tierIds.includes(t.id)} onChange={(on) => set({ tierIds: on ? [...r.tierIds, t.id] : r.tierIds.filter((x) => x !== t.id) })} />)}</div>}</Field> : null}
          <div className="grid sm:grid-cols-2 gap-4 items-start">
            <Num label="Priorita" min={1} max={999} value={r.priority} onChange={(v) => set({ priority: v || 1 })} hint="Nižší číslo má přednost" />
            <Toggle label="Jde kombinovat s dalšími slevami" checked={r.stackable} onChange={(stackable) => set({ stackable })} />
          </div>
        </div>
      </details>
      {error ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p> : null}
    </Dialog>
  );
}

function RewardDialog({ initial, isNew, onClose }: { initial: Reward; isNew: boolean; onClose: () => void }) {
  const { draft, change, act } = useAdmin();
  const [r, setR] = useState(initial);
  const [error, setError] = useState('');
  const task = useTask();
  const set = (p: Partial<Reward>) => setR((x) => ({ ...x, ...p }));
  const save = () => {
    const rewards = isNew ? [...draft.rewards, r] : draft.rewards.map((x) => (x.id === r.id ? r : x));
    const c = configSchema.safeParse({ ...draft, rewards });
    const mine = c.success ? null : c.error.issues.find((i) => i.path[0] === 'rewards');
    if (mine) { setError(mine.message); return; }
    change((d) => ({ ...d, rewards }));
    onClose();
  };
  const upload = (f: File) => task.run('img', async () => { const a = await act<{ asset: { id: string } }>('asset.upload', { kind: 'reward', base64: await fileToBase64(f), use: false }); set({ image: a.asset.id }); });
  return (
    <Dialog title={isNew ? 'Nová odměna' : 'Odměna'} onClose={onClose}
      footer={<>{!isNew ? <Btn tone="danger" className="mr-auto" onClick={() => { change((d) => ({ ...d, rewards: d.rewards.filter((x) => x.id !== r.id) })); onClose(); }}>Smazat</Btn> : null}<Btn onClick={onClose}>Zrušit</Btn><Btn tone="main" onClick={save}>{isNew ? 'Přidat' : 'Hotovo'}</Btn></>}>
      <Text label="Název" value={r.name} maxLength={80} placeholder="Káva zdarma" onChange={(name) => set({ name })} />
      <Num label={`Cena v ${draft.mode === 'points' ? 'bodech' : 'razítkách'}`} min={1} value={r.cost} onChange={(v) => set({ cost: v || 1 })} />
      <EffectFields value={r.effect} onChange={(e) => set({ effect: e })} path="reward.effect" />
      <Text label="Popis (nepovinné)" value={r.description} rows={2} maxLength={300} onChange={(description) => set({ description })} />
      <div className="flex items-center gap-4">
        {r.image ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={`/api/loyalty/asset/${r.image}?v=s`} alt="" className="w-20 h-20 object-cover rounded" /> : null}
        <FileBtn busy={task.busy === 'img'} onFile={upload}>{r.image ? 'Změnit fotku' : 'Přidat fotku'}</FileBtn>
        {r.image ? <Btn tone="text" onClick={() => set({ image: null })}>Odebrat</Btn> : null}
      </div>
      {task.note}
      <Toggle label="V nabídce" checked={r.active} onChange={(active) => set({ active })} />
      {error ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p> : null}
    </Dialog>
  );
}
export const fileToBase64 = (f: Blob) => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => bad(new Error('Soubor nejde přečíst.')); r.readAsDataURL(f); });
export function FileBtn({ children, onFile, busy, accept = 'image/png,image/jpeg,image/webp,image/svg+xml', tone = 'line' }: { children: React.ReactNode; onFile: (f: File) => void; busy?: boolean; accept?: string; tone?: 'line' | 'main' | 'text' }) {
  const ref = React.useRef<HTMLInputElement>(null);
  return <><input ref={ref} type="file" accept={accept} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} /><Btn tone={tone} busy={busy} onClick={() => ref.current?.click()}>{children}</Btn></>;
}

function Tiers() {
  const { draft, change } = useAdmin();
  const set = (id: string, p: Partial<Tier>) => change((d) => ({ ...d, tiers: d.tiers.map((t) => (t.id === id ? { ...t, ...p } : t)) }));
  const add = () => change((d) => {
    const top = Math.max(0, ...d.tiers.map((t) => t.threshold));
    const make = (name: string, threshold: number, multiplier: number, color: string | null): Tier => ({ id: localId('t'), name, threshold, multiplier, discount: 0, cardColor: color, cardColor2: null, cardImage: null });
    return { ...d, tiers: d.tiers.length ? [...d.tiers, make(`Úroveň ${d.tiers.length + 1}`, top * 2 || 500, 1, null)] : [make('Člen', 0, 1, null), make('Štamgast', d.mode === 'points' ? 500 : 20, 1.25, null)] };
  });
  return (
    <Section title="Úrovně" hint={`Kdo nasbírá víc, má jinou kartu, sbírá rychleji nebo má stálou slevu na všechno. Počítají se ${draft.mode === 'points' ? 'body' : 'razítka'} za celou dobu.`} action={<Btn onClick={add}><Plus className="h-4 w-4" />Přidat úroveň</Btn>}>
      {!draft.tiers.length ? null : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {draft.tiers.map((t, i) => (
            <li key={t.id} className="py-4 grid grid-cols-2 lg:grid-cols-[minmax(0,1fr)_9rem_6.5rem_8rem_12rem_auto] gap-3 items-end">
              <Text label="Název" value={t.name} maxLength={40} onChange={(name) => set(t.id, { name })} path={`tiers.${i}.name`} />
              <Num label="Od" unit={unitLabel(t.threshold, draft.mode)} value={t.threshold} max={100_000_000} onChange={(v) => set(t.id, { threshold: v ?? 0 })} />
              <Num label="Násobič" unit="×" int={false} min={1} max={10} empty={1} value={t.multiplier} onChange={(v) => set(t.id, { multiplier: v || 1 })} />
              <Num label="Stálá sleva" unit="%" int={false} max={100} value={t.discount} onChange={(v) => set(t.id, { discount: v ?? 0 })} />
              {t.cardColor ? <Color label="Barva karty" value={t.cardColor} onChange={(cardColor) => set(t.id, { cardColor })} /> : <Btn onClick={() => set(t.id, { cardColor: draft.design.card.bg.color })}>Jiná barva karty</Btn>}
              <Btn tone="danger" onClick={() => change((d) => ({ ...d, tiers: d.tiers.filter((x) => x.id !== t.id), rules: d.rules.map((r) => ({ ...r, tierIds: r.tierIds.filter((x) => x !== t.id) })) }))}>Smazat</Btn>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Simulator() {
  const { draft, run, program, persist } = useAdmin();
  const [price, setPrice] = useState<number | null>(150);
  const [order, setOrder] = useState<number | null>(10);
  const [days, setDays] = useState<'30' | '90'>('30');
  const [share, setShare] = useState<number | null>(40);
  const [r, setR] = useState<{ receipts: number; revenue: number; totalCost: number; costPercent: number; rules: { id: string; name: string; cost: number; uses: number }[]; rewardsCost: number; note: string } | null>(null);
  const task = useTask();
  const demo = useMemo(() => {
    const n = Math.max(0, (order ?? 1) - 1);
    // Ukázka počítá se vzorovým zbožím, proto se omezení na produkty a čas neuplatní.
    const cfg: ProgramConfig = { ...draft, stamps: { ...draft.stamps, productIds: [], categories: [] }, rules: draft.rules.map((x) => ({ ...x, scope: { productIds: [], categories: [] }, counts: { ...x.counts, productIds: [], categories: [] }, days: [], hours: null, validFrom: null, validTo: null, storeIds: [], tierIds: [], effect: x.effect.type === 'product' ? { ...x.effect, type: 'cheapest' as const } : x.effect })) };
    return evaluate({ config: cfg, card: { balance: hasSlots(cfg) ? n % cfg.stamps.goal : 0, lifetime: 0, counters: Object.fromEntries(cfg.rules.map((x) => [x.id, n])) }, lines: [{ index: 0, productId: 'vzorek', price: price ?? 0, quantity: 1 }], storeId: program.storeIds[0], now: new Date() });
  }, [draft, price, order, program.storeIds]);
  return (
    <Section title="Vyzkoušet a spočítat náklady">
      <div className="flex flex-wrap items-center gap-2 text-sm"><Num inline label="Pořadí nákupu" min={1} value={order} onChange={setOrder} unit=". nákup za" /><Num inline label="Cena" int={false} value={price} onChange={setPrice} unit="Kč" /></div>
      <p className="mt-3 font-medium" aria-live="polite">Zákazník zaplatí {kc(Math.max(0, (price ?? 0) - demo.discountTotal))}{demo.discounts[0] ? ` (${demo.discounts.map((d) => d.name).join(', ')})` : ''} a dostane {formatBalance(demo.earned, draft.mode)}.</p>
      <div className="mt-6 pt-5 border-t border-gray-200 dark:border-gray-700">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Kolik by program stál za posledních</span><Pick inline label="Období" value={days} onChange={setDays} options={[{ id: '30', label: '30 dní' }, { id: '90', label: '90 dní' }]} /><span>s kartou na</span><Num inline label="Podíl členů" min={1} max={100} value={share} onChange={setShare} unit="% nákupů" />
          <Btn busy={task.busy === 'sim'} onClick={() => task.run('sim', async () => { await persist(); setR(await run('simulate.history', { days: Number(days), memberShare: share || 40 })); })}>Spočítat</Btn>
        </div>
        {task.note}
        {r ? r.receipts ? (
          <div className="mt-4 text-sm">
            <p className="text-base font-semibold">Asi {kc(Math.round(r.totalCost))}, tedy {r.costPercent.toLocaleString('cs-CZ')} % z tržby {kc(Math.round(r.revenue))}</p>
            <ul className="mt-2 space-y-1">{r.rules.map((x) => <li key={x.id} className="flex justify-between gap-4 max-w-md"><span>{x.name} ({x.uses}×)</span><span className="tabular-nums">{kc(Math.round(x.cost))}</span></li>)}{r.rewardsCost ? <li className="flex justify-between gap-4 max-w-md"><span>Odměny za body</span><span className="tabular-nums">{kc(Math.round(r.rewardsCost))}</span></li> : null}</ul>
            <p className={`${mutedClass} mt-2 max-w-prose`}>{r.note}</p>
          </div>
        ) : <Empty>V tomhle období nejsou žádné prodeje.</Empty> : null}
      </div>
    </Section>
  );
}

export function Rules() {
  const restaurant = useStore()?.type === 'restaurant';
  const { draft, change, program } = useAdmin();
  const [rule, setRule] = useState<{ r: Rule; isNew: boolean } | null>(null);
  const [reward, setReward] = useState<{ r: Reward; isNew: boolean } | null>(null);
  const stamps = draft.mode === 'stamps';
  const setMode = (mode: 'points' | 'stamps') => {
    if (mode === draft.mode) return;
    if (program.members && !confirm(`Zákazníkům se stav převede: 1 razítko = ${draft.stampValue} bodů. Projeví se to po publikování. Pokračovat?`)) return;
    change((d) => ({ ...d, mode, stamps: mode === 'stamps' && !d.stamps.slots.length && !d.rewards.length ? { ...d.stamps, slots: [slot(d.stamps.goal, 100)] } : d.stamps }));
  };
  return (
    <div className="space-y-6">
      <Section title="Co zákazník sbírá">
        <Seg label="Režim" value={draft.mode} onChange={setMode} options={[{ id: 'points', label: 'Body za útratu' }, { id: 'stamps', label: 'Razítka' }]} />
        <div className="mt-5 space-y-5">
          {stamps ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm"><span>1 razítko za</span><Pick inline label="Za co" value={draft.stamps.per} onChange={(per) => change((d) => ({ ...d, stamps: { ...d.stamps, per } }))} options={[{ id: 'item', label: 'každou položku' }, { id: 'receipt', label: 'celý nákup' }]} /><span>, karta má</span><Num inline label="Počet políček" min={2} max={50} value={draft.stamps.goal} onChange={(v) => change((d) => { const goal = v || 10; return { ...d, stamps: { ...d.stamps, goal, slots: d.stamps.slots.filter((x) => x.at <= goal) } }; })} unit="políček" /></div>
              <SlotsEditor goal={draft.stamps.goal} items={draft.stamps.per === 'item'} slots={draft.stamps.slots} onChange={(slots) => change((d) => ({ ...d, stamps: { ...d.stamps, slots } }))}>
                {(value, put) => <EffectFields value={value} onChange={put} path="stamps.effect" />}
              </SlotsEditor>
              <Field label={draft.stamps.per === 'item' ? 'Za které zboží' : 'Nákup musí obsahovat'}>{() => <ScopePicker empty="Všechno" value={draft.stamps} onChange={(v) => change((d) => ({ ...d, stamps: { ...d.stamps, ...v } }))} />}</Field>
            </>
          ) : <div className="flex flex-wrap items-center gap-2 text-sm"><span>1 bod za každých</span><Num inline label="Kč za bod" int={false} min={0.1} max={100_000} value={draft.points.perCzk} onChange={(v) => change((d) => ({ ...d, points: { ...d.points, perCzk: v || 10 } }))} unit="Kč, zaokrouhluje se dolů" /></div>}
          {restaurant && !stamps && <Field label="Za které kategorie a produkty se připisují body">{() => <ScopePicker empty="Celá nabídka" value={draft.points.scope ?? {categories:[], productIds:[]}} onChange={scope => change(d => ({...d,points:{...d.points,scope}}))}/>}</Field>}
          <div className="grid sm:grid-cols-3 gap-4">
            <Num label="Nejmenší nákup" unit="Kč" value={stamps ? draft.stamps.minPurchase : draft.points.minPurchase} onChange={(v) => change((d) => (stamps ? { ...d, stamps: { ...d.stamps, minPurchase: v ?? 0 } } : { ...d, points: { ...d.points, minPurchase: v ?? 0 } }))} />
            <Num label="Platnost" unit="měsíců" max={120} value={draft.expiryMonths} onChange={(v) => change((d) => ({ ...d, expiryMonths: v ?? 0 }))} hint="0 = nepropadají" />
            <Num label="Vítací bonus" unit={unitLabel(draft.welcome.amount, draft.mode)} max={100_000} value={draft.welcome.amount} onChange={(v) => change((d) => ({ ...d, welcome: { ...d.welcome, amount: v ?? 0 } }))} hint={draft.welcome.amount ? undefined : '0 = žádný'} />
          </div>
          {draft.welcome.amount ? <Pick label="Kdy ho zákazník dostane" value={draft.welcome.when} onChange={(w) => change((d) => ({ ...d, welcome: { ...d.welcome, when: w } }))} options={[{ id: 'first_purchase', label: 'Po prvním nákupu (chrání před falešnými účty)' }, { id: 'verified', label: 'Hned po potvrzení e-mailu' }]} /> : null}
        </div>
      </Section>

      <Section title="Automatické slevy" hint="Pokladna je dá do košíku sama, jakmile načte kartu." action={<Btn onClick={() => setRule({ r: newRule(), isNew: true })}><Plus className="h-4 w-4" />Přidat slevu</Btn>}>
        {draft.rules.length ? (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {draft.rules.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-3">
                <button type="button" onClick={() => setRule({ r, isNew: false })} className="flex-1 min-w-0 text-left"><span className={`block font-medium ${r.active ? '' : 'opacity-60'}`}>{r.name}</span><span className={mutedClass}>{r.active ? describeRule(r) : 'Vypnuto'}{r.validTo ? `, do ${new Date(r.validTo).toLocaleDateString('cs-CZ')}` : ''}</span></button>
                <Btn tone="text" aria-label={`Upravit ${r.name}`} onClick={() => setRule({ r, isNew: false })}><Pencil className="h-4 w-4" /></Btn>
                <Toggle1 label={r.name} on={r.active} set={(active) => change((d) => ({ ...d, rules: d.rules.map((x) => (x.id === r.id ? { ...x, active } : x)) }))} />
              </li>
            ))}
          </ul>
        ) : <div className="flex flex-wrap gap-2">{PRESETS.map((p) => <Btn key={p.label} onClick={() => setRule({ r: p.make(), isNew: true })}>{p.label}</Btn>)}</div>}
        {draft.rules.length ? (
          <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 space-y-1">
            {draft.rules.length > 1 ? <Pick label="Když vyjde víc slev najednou" className="max-w-md mb-3" value={draft.combine} onChange={(combine) => change((d) => ({ ...d, combine }))} options={[{ id: 'best', label: 'Použít jen nejvýhodnější' }, { id: 'priority', label: 'Použít tu s nejvyšší prioritou' }, { id: 'all', label: 'Sečíst všechny' }]} /> : null}
            <Toggle label="Kombinovat s odměnou za body" checked={draft.combineWithRewards} onChange={(v) => change((d) => ({ ...d, combineWithRewards: v }))} />
            <Toggle label="Kombinovat s ruční slevou pokladní" checked={draft.combineWithManual} onChange={(v) => change((d) => ({ ...d, combineWithManual: v }))} />
          </div>
        ) : null}
      </Section>

      {hasSlots(draft) ? null : <Section title={stamps ? 'Odměny za razítka' : 'Odměny za body'} action={<Btn onClick={() => setReward({ isNew: true, r: { id: localId('w'), name: '', description: '', cost: stamps ? draft.stamps.goal : 100, effect: effect({ type: 'amount', value: 50 }), active: true, image: null } })}><Plus className="h-4 w-4" />Přidat odměnu</Btn>}>
        {draft.rewards.length ? (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {[...draft.rewards].sort((a, b) => a.cost - b.cost).map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-3">
                <button type="button" onClick={() => setReward({ r, isNew: false })} className="flex-1 min-w-0 text-left"><span className={`block font-medium ${r.active ? '' : 'opacity-60'}`}>{r.name}</span><span className={mutedClass}>{formatBalance(r.cost, draft.mode)}, {describeEffect(r.effect)}</span></button>
                <Btn tone="text" aria-label={`Upravit ${r.name}`} onClick={() => setReward({ r, isNew: false })}><Pencil className="h-4 w-4" /></Btn>
                <Toggle1 label={r.name} on={r.active} set={(active) => change((d) => ({ ...d, rewards: d.rewards.map((x) => (x.id === r.id ? { ...x, active } : x)) }))} />
              </li>
            ))}
          </ul>
        ) : <Empty>{stamps ? 'Dejte slevu na políčko kartičky, nebo přidejte odměnu, kterou si zákazník za razítka vybere.' : 'Bez odměn se body jen sbírají. Přidejte první.'}</Empty>}
      </Section>}

      <Tiers />

      <Section title="Nepočítá se" hint="Tabák, dárkové poukazy, zálohy, vratné obaly. Na tohle zboží nejsou body ani slevy.">
        <ScopePicker empty="Počítá se všechno" value={draft.excluded} onChange={(excluded) => change((d) => ({ ...d, excluded }))} />
      </Section>

      <Section title="Bonusy navíc">
        <Toggle label="Narozeniny" hint="Zákazník, který vyplní datum narození, dostane bonus, nejdřív 30 dní po vyplnění. Datum zadá jen jednou, opravíte ho u zákazníka. Gratulaci e-mailem jen se souhlasem s novinkami." checked={draft.birthday.enabled} onChange={(enabled) => change((d) => ({ ...d, birthday: { enabled, bonus: d.birthday.bonus || (stamps ? 1 : 50) } }))}><Num inline label="Bonus k narozeninám" value={draft.birthday.bonus} onChange={(v) => change((d) => ({ ...d, birthday: { ...d.birthday, bonus: v ?? 0 } }))} unit={unitLabel(draft.birthday.bonus, draft.mode)} /></Toggle>
        <Toggle label="Doporučení kamaráda" hint="Bonus dostanou oba, až nový zákazník potvrdí e-mail a nakoupí aspoň za zadanou částku." checked={draft.referral.enabled} onChange={(enabled) => change((d) => ({ ...d, referral: { ...d.referral, enabled, bonus: d.referral.bonus || (stamps ? 1 : 50) } }))}><Num inline label="Bonus za doporučení" value={draft.referral.bonus} onChange={(v) => change((d) => ({ ...d, referral: { ...d.referral, bonus: v ?? 0 } }))} unit={unitLabel(draft.referral.bonus, draft.mode)} />
          <Num inline label="Nejmenší nákup nového zákazníka" value={draft.referral.minPurchase} onChange={(v) => change((d) => ({ ...d, referral: { ...d.referral, minPurchase: v ?? 0 } }))} unit="Kč" />
          <Num inline label="Nejvíc odměn jednomu zákazníkovi za měsíc" value={draft.referral.monthlyLimit} min={1} max={1000} empty={1} onChange={(v) => change((d) => ({ ...d, referral: { ...d.referral, monthlyLimit: v ?? 1 } }))} /></Toggle>
      </Section>

      <Simulator />
      {rule ? <RuleDialog initial={rule.r} isNew={rule.isNew} onClose={() => setRule(null)} /> : null}
      {reward ? <RewardDialog initial={reward.r} isNew={reward.isNew} onClose={() => setReward(null)} /> : null}
    </div>
  );
}
const Toggle1 = ({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) => <Switch checked={on} onChange={set} label={`${label}: zapnuto`} />;
