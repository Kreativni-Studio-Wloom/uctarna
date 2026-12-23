'use client';

import React, { useEffect, useState } from 'react';
import type { ProgramStats } from '@/lib/loyalty/server/stats';
import { formatBalance } from '@/lib/loyalty/config';
import { kc, useAdmin, when } from './data';
import { QrBox } from './Address';
import { SOURCE } from './Customers';
import { Btn, Empty, mutedClass, Section, Seg } from './ui';

type Range = '7' | '30' | '90' | '365';
const day = (back: number) => new Date(Date.now() - back * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });

/** Sloupce po dnech (delší období po týdnech), hodnota při najetí i v tabulce pro čtečky. */
function Bars({ days, pick, label }: { days: ProgramStats['days']; pick: (d: ProgramStats['days'][number]) => number; label: string }) {
  const step = days.length > 120 ? 14 : days.length > 45 ? 7 : 1;
  const bars = [];
  for (let i = 0; i < days.length; i += step) { const part = days.slice(i, i + step); bars.push({ day: part[0].day, n: part.reduce((s, d) => s + pick(d), 0) }); }
  const max = Math.max(1, ...bars.map((b) => b.n));
  const [at, setAt] = useState<number | null>(null);
  const fmt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' });
  const b = at === null ? null : bars[at];
  return (
    <figure>
      <figcaption className="flex justify-between gap-3 text-sm mb-2"><span className="font-medium">{label}</span><span className="tabular-nums text-gray-600 dark:text-gray-400">{b ? `${step > 1 ? 'od ' : ''}${fmt(b.day)}: ${b.n}` : `celkem ${bars.reduce((s, x) => s + x.n, 0)}`}</span></figcaption>
      <div className="flex items-end gap-[2px] h-24 border-b border-gray-300 dark:border-gray-600" onPointerLeave={() => setAt(null)} aria-hidden>
        {bars.map((x, i) => <span key={x.day} onPointerEnter={() => setAt(i)} className="flex-1 h-full flex items-end"><span className={`block w-full rounded-t-sm ${at === i ? 'bg-brand-800 dark:bg-brand-300' : 'bg-brand-500'}`} style={{ height: x.n ? `${Math.max(3, (x.n / max) * 100)}%` : 0 }} /></span>)}
      </div>
      <div className="flex justify-between text-xs text-gray-600 dark:text-gray-400 mt-1"><span>{bars[0] ? fmt(bars[0].day) : ''}</span><span>{bars.length ? fmt(bars[bars.length - 1].day) : ''}</span></div>
      <table className="sr-only"><caption>{label}</caption><tbody>{bars.map((x) => <tr key={x.day}><th>{x.day}</th><td>{x.n}</td></tr>)}</tbody></table>
    </figure>
  );
}
const Fact = ({ value, label, note }: { value: string; label: string; note?: string }) => <div className="py-3"><p className="text-2xl font-bold tabular-nums leading-tight">{value}</p><p className="text-sm">{label}</p>{note ? <p className={mutedClass}>{note}</p> : null}</div>;

export function Overview({ go }: { go: (tab: 'pravidla' | 'vzhled' | 'adresa' | 'zakaznici') => void }) {
  const { run, program, draft } = useAdmin();
  const [range, setRange] = useState<Range>('30');
  const [s, setS] = useState<ProgramStats | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { let on = true; setError(''); run<ProgramStats>('stats', { from: day(Number(range) - 1), to: day(0) }).then((r) => on && setS(r), (e) => on && setError((e as Error).message)); return () => { on = false; }; }, [run, range]);
  const todo = [
    { ok: draft.stamps.slots.length > 0 || draft.rules.some((r) => r.active) || draft.rewards.some((r) => r.active), text: 'Přidejte slevu nebo odměnu', tab: 'pravidla' as const },
    { ok: !!draft.design.logo, text: 'Nahrajte logo a vyberte vzhled', tab: 'vzhled' as const },
    { ok: !!program.slug, text: 'Zvolte adresu stránky', tab: 'adresa' as const },
  ].filter((t) => !t.ok);
  return (
    <div className="space-y-6">
      {todo.length && !program.published ? <Section title="Než publikujete"><ul className="divide-y divide-gray-200 dark:divide-gray-700">{todo.map((t) => <li key={t.text} className="flex items-center justify-between gap-3 py-1"><span>{t.text}</span><Btn onClick={() => go(t.tab)}>Otevřít</Btn></li>)}</ul></Section> : null}
      {program.published && program.members === 0 && program.slug ? <Section title="Program běží. Teď ho ukažte zákazníkům" hint="Vytiskněte QR kód na pult a na dveře."><QrBox /></Section> : null}
      <Section title="Jak se programu daří" action={<Seg label="Období" value={range} onChange={setRange} options={[{ id: '7', label: '7 dní' }, { id: '30', label: '30 dní' }, { id: '90', label: '90 dní' }, { id: '365', label: 'Rok' }]} />}>
        {error ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p> : !s ? <Empty>Počítám…</Empty> : (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 divide-gray-200">
              <Fact value={s.members.toLocaleString('cs-CZ')} label="členů" note={`${s.newMembers} nových`} />
              <Fact value={`${s.memberShare.toLocaleString('cs-CZ', { maximumFractionDigits: 0 })} %`} label="tržby od členů" note={kc(Math.round(s.memberRevenue))} />
              <Fact value={kc(Math.round(s.discountCost))} label="poskytnuté slevy" note={s.memberRevenue ? `${((s.discountCost / s.memberRevenue) * 100).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} % z tržby členů` : undefined} />
              <Fact value={s.avgMember ? kc(Math.round(s.avgMember)) : '–'} label="průměrný nákup člena" note={s.avgOther ? `ostatní ${kc(Math.round(s.avgOther))}` : undefined} />
            </div>
            <div className="grid md:grid-cols-2 gap-8"><Bars days={s.days} pick={(d) => d.purchases} label="Nákupy s kartou" /><Bars days={s.days} pick={(d) => d.newMembers} label="Nové karty" /></div>
            <p className={mutedClass}>Nakoupilo členů: {s.activeMembers}, v průměru {s.visitsPerActiveMember.toLocaleString('cs-CZ')}×. Vydáno {formatBalance(s.earned, s.unit)}, uplatněno {s.spent.toLocaleString('cs-CZ')}, propadlo {s.expired.toLocaleString('cs-CZ')}. Zákazníci mají na kartách {formatBalance(s.outstanding, s.unit)}.</p>
          </div>
        )}
      </Section>
      {s && s.rules.length ? (
        <Section title="Co fungovalo">
          <table className="w-full text-sm"><thead><tr className="text-left text-gray-600 dark:text-gray-400"><th className="font-normal pb-2">Sleva nebo odměna</th><th className="font-normal pb-2 text-right">Použito</th><th className="font-normal pb-2 text-right">Slevy</th><th className="font-normal pb-2 text-right hidden sm:table-cell">Tržba nákupů</th></tr></thead><tbody>{s.rules.map((r) => <tr key={r.id} className="border-t border-gray-200 dark:border-gray-700"><td className="py-2.5 pr-3">{r.name}</td><td className="text-right tabular-nums">{r.uses}×</td><td className="text-right tabular-nums">{kc(r.discount)}</td><td className="text-right tabular-nums hidden sm:table-cell">{kc(r.revenue)}</td></tr>)}</tbody></table>
        </Section>
      ) : null}
      {s && (s.top.length || s.lapsed.length || Object.keys(s.sources).length) ? (
        <div className="grid md:grid-cols-2 gap-6">
          {s.top.length ? <Section title="Nejvěrnější"><ol className="text-sm divide-y divide-gray-200 dark:divide-gray-700">{s.top.map((c) => <li key={c.cardId} className="flex justify-between gap-3 py-2"><span className="truncate">{c.name || 'Bez jména'}</span><span className="tabular-nums whitespace-nowrap">{c.purchases}×, {kc(Math.round(c.spent))}</span></li>)}</ol></Section> : null}
          {s.lapsed.length ? <Section title="Přestali chodit" hint="Bez nákupu déle než 60 dní."><ol className="text-sm divide-y divide-gray-200 dark:divide-gray-700">{s.lapsed.map((c) => <li key={c.cardId} className="flex justify-between gap-3 py-2"><span className="truncate">{c.name || 'Bez jména'}</span><span className="whitespace-nowrap">naposled {when(c.lastPurchaseAt)}</span></li>)}</ol></Section> : null}
          {Object.keys(s.sources).length ? <Section title="Odkud přišli noví členové"><ul className="text-sm divide-y divide-gray-200 dark:divide-gray-700">{Object.entries(s.sources).sort((a, b) => b[1] - a[1]).map(([k, n]) => { const [t, store] = k.split(':'); return <li key={k} className="flex justify-between gap-3 py-2"><span>{store ? `${store} (${SOURCE[t] ?? t})` : SOURCE[t] ?? t}</span><span className="tabular-nums">{n}</span></li>; })}</ul></Section> : null}
        </div>
      ) : null}
      {s?.truncated ? <Empty>Prodejů je hodně, starší část období se do výpočtu nevešla.</Empty> : null}
    </div>
  );
}
