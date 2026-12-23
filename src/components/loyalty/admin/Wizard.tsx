'use client';

import React, { useState } from 'react';
import type { ProgramView } from '@/lib/loyalty/server/actions';
import { SlugField } from './Address';
import { ProgramCtx, useAdmin, type ProgramData } from './data';
import { LogoField, Templates } from './Design';
import { Frame } from './Preview';
import { slot, SlotsEditor } from './Slots';
import { Btn, Check, inputClass, mutedClass, Num, Pick, Text, useTask } from './ui';

type Kind = 'stamps' | 'points';

const Step = ({ n, title, children }: { n: number; title: string; children: React.ReactNode }) => <div className="space-y-5"><p className={mutedClass}>Krok {n} ze 3</p><h3 className="text-2xl font-bold !mt-1">{title}</h3>{children}</div>;

/** Krok 1: co zákazník dostane. Program vznikne až po něm. */
export function Start({ data, onCreated }: { data: ProgramData; onCreated: () => void }) {
  const free = (data.data?.stores ?? []).filter((s) => !s.programId);
  const [ids, setIds] = useState<string[]>([data.storeId]);
  const own = data.data?.stores.find((s) => s.id === data.storeId);
  const [name, setName] = useState(own?.name ?? '');
  const [kind, setKind] = useState<Kind>('stamps');
  const [stampFor, setStampFor] = useState<'item' | 'receipt'>('item');
  const [goal, setGoal] = useState<number | null>(10);
  const [slots, setSlots] = useState([slot(5, 50), slot(10, 100)]);
  const [per, setPer] = useState<number | null>(1);
  const [cost, setCost] = useState<number | null>(1000);
  const [off, setOff] = useState<number | null>(10);
  const [offUnit, setOffUnit] = useState<'percent' | 'amount'>('percent');
  const [keep, setKeep] = useState<'once' | 'always'>('once');
  const task = useTask();
  const create = () => task.run('create', async () => {
    const value = off || 10;
    const always = keep === 'always' && offUnit === 'percent';
    const config = kind === 'stamps'
      ? { mode: 'stamps', stamps: { goal: goal || 10, per: stampFor, slots } }
      : { mode: 'points', points: { perCzk: per || 1 }, ...(always
        ? { tiers: [{ id: 't1', name: 'Člen', threshold: 0 }, { id: 't2', name: 'Stálý zákazník', threshold: cost || 1000, discount: value }] }
        : { rewards: [{ id: 'w1', name: offUnit === 'percent' ? `Sleva ${value} % na celý nákup` : `Sleva ${value} Kč`, cost: cost || 1000, effect: { type: offUnit, value } }] }) };
    await data.run<{ program: ProgramView }>('program.create', { storeIds: ids, name, config });
    onCreated();
    await data.reload();
  });
  const options: { id: Kind; title: string; body: React.ReactNode }[] = [
    { id: 'stamps', title: 'Kartička s razítky', body: (
      <>
        <span>1 razítko za</span><Pick inline label="Za co" value={stampFor} onChange={setStampFor} options={[{ id: 'item', label: 'každou položku' }, { id: 'receipt', label: 'celý nákup' }]} /><span>, karta má</span><Num inline label="Počet políček" min={2} max={50} value={goal} onChange={(v) => { setGoal(v); const g = v || 10; setSlots((x) => { const y = x.filter((s) => s.at <= g); return y.length ? y : [slot(g, 100)]; }); }} unit="políček" />
        <div className="w-full pt-2"><SlotsEditor goal={goal || 10} items={stampFor === 'item'} slots={slots} onChange={setSlots}>{(e, put) => <Num inline label="Sleva" min={1} max={100} value={e.value} onChange={(v) => put({ ...e, value: v || 1 })} unit="% (100 = zdarma)" />}</SlotsEditor></div>
      </>
    ) },
    { id: 'points', title: 'Body za útratu', body: (
      <>
        <span>1 bod za</span><Num inline label="Kč za bod" min={1} value={per} onChange={setPer} unit="Kč," /><span>za</span><Num inline label="Bodů" min={1} value={cost} onChange={setCost} unit="bodů sleva" /><Num inline label="Sleva" min={1} max={offUnit === 'percent' ? 100 : 100_000} value={off} onChange={setOff} /><Pick inline label="Jednotka slevy" value={offUnit} onChange={setOffUnit} options={[{ id: 'percent', label: '% na všechno' }, { id: 'amount', label: 'Kč' }]} />
        {offUnit === 'percent' ? <Pick inline label="Jak dlouho" value={keep} onChange={setKeep} options={[{ id: 'once', label: 'na jeden nákup, body se odečtou' }, { id: 'always', label: 'napořád na každý nákup' }]} /> : null}
      </>
    ) },
  ];
  return (
    <div className="max-w-2xl mx-auto">
      <Step n={1} title="Co zákazníci dostanou?">
        <div role="radiogroup" aria-label="Druh programu" className="space-y-3">
          {options.map((o) => (
            <div key={o.id} className={`rounded-xl border-2 bg-white dark:bg-gray-800 ${kind === o.id ? 'border-brand-600' : 'border-gray-200 dark:border-gray-700'}`}>
              <button type="button" role="radio" aria-checked={kind === o.id} onClick={() => setKind(o.id)} className="w-full text-left px-4 py-4 font-semibold">{o.title}</button>
              {kind === o.id ? <div className="px-4 pb-4 flex flex-wrap items-center gap-2 text-sm">{o.body}</div> : null}
            </div>
          ))}
        </div>
        <p className={mutedClass}>Další slevy, odměny a úrovně přidáte kdykoli.</p>
        <label className="block text-sm font-medium">Název na kartě<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={`${inputClass} mt-1 font-normal`} /></label>
        {free.length > 1 ? <fieldset><legend className="text-sm font-medium">Kde karta platí</legend>{free.map((s) => <Check key={s.id} label={s.name} checked={ids.includes(s.id)} onChange={(on) => setIds(on ? [...ids, s.id] : ids.filter((x) => x !== s.id))} />)}</fieldset> : null}
        {task.note}
        <Btn tone="main" className="w-full sm:w-auto" busy={!!task.busy} disabled={!name.trim() || !ids.length || (kind === 'stamps' && !slots.length)} onClick={create}>Pokračovat na vzhled</Btn>
      </Step>
    </div>
  );
}

export function Finish({ onDone }: { onDone: (publish: boolean) => void }) {
  const { draft, program, change } = useAdmin();
  const [step, setStep] = useState<2 | 3>(2);
  const op = draft.terms.operator;
  const set = (p: Partial<typeof op>) => change((d) => ({ ...d, terms: { ...d.terms, operator: { ...d.terms.operator, ...p } } }));
  if (step === 2) return (
    <div className="grid lg:grid-cols-[1fr_300px] gap-8 items-start max-w-5xl mx-auto">
      <Step n={2} title="Jak má karta vypadat?">
        <LogoField />
        <Templates />
        <Btn tone="main" className="w-full sm:w-auto" onClick={() => setStep(3)}>Pokračovat na adresu</Btn>
      </Step>
      <div className="max-w-[300px] w-full mx-auto lg:sticky lg:top-36"><Frame program={program} config={draft} screen="page" device="mobile" /></div>
    </div>
  );
  return (
    <div className="max-w-2xl mx-auto">
      <Step n={3} title="Adresa a kontakt">
        <SlugField autoSuggest />
        <p className="text-sm">Tyhle údaje uvidí zákazníci v podmínkách programu.</p>
        <div className="grid sm:grid-cols-2 gap-4"><Text label="Firma nebo jméno" value={op.name} onChange={(name) => set({ name })} /><Text label="IČO" value={op.ico} inputMode="numeric" onChange={(ico) => set({ ico })} /><Text label="Sídlo" value={op.address} onChange={(address) => set({ address })} /><Text label="E-mail pro zákazníky" type="email" value={op.email} path="terms.operator.email" onChange={(email) => set({ email })} /></div>
        <div className="flex flex-wrap gap-2"><Btn onClick={() => setStep(2)}>Zpět</Btn><Btn tone="main" disabled={!program.slug || !op.name || !op.address || !op.email} onClick={() => onDone(true)}>Zkontrolovat a spustit</Btn><Btn tone="text" onClick={() => onDone(false)}>Dokončit později</Btn></div>
      </Step>
    </div>
  );
}
export { ProgramCtx };
