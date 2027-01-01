'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type { ProgramView } from '@/lib/loyalty/server/actions';
import { programTerms } from '@/lib/loyalty/terms';
import { download, kc, useAdmin, when } from './data';
import { Btn, Check, Dialog, Empty, inputClass, mutedClass, Num, Section, Text, Toggle, useTask } from './ui';

function StoresAndStatus() {
  const { program, stores, act, reload } = useAdmin();
  const [ids, setIds] = useState(program.storeIds);
  const [days, setDays] = useState<number | null>(30);
  const task = useTask();
  const changed = [...ids].sort().join() !== [...program.storeIds].sort().join();
  const status = (s: 'active' | 'off' | 'ending') => task.run(s, async () => { await act('program.status', { status: s, days: days || 30 }); });
  return (
    <>
      {stores.length > 1 ? (
        <Section title="Prodejny" hint="Body a karty platí ve všech vybraných prodejnách.">
          {stores.map((s) => { const other = !!s.programId && s.programId !== program.id; return <Check key={s.id} label={`${s.name}${other ? ' (má vlastní program)' : ''}`} checked={ids.includes(s.id)} onChange={(on) => !other && setIds(on ? [...ids, s.id] : ids.filter((x) => x !== s.id))} />; })}
          {changed ? <Btn tone="main" className="mt-3" busy={task.busy === 'stores'} disabled={!ids.length} onClick={() => task.run('stores', async () => { await act('program.stores', { storeIds: ids }); await reload(); return 'Uloženo.'; })}>Uložit prodejny</Btn> : null}
        </Section>
      ) : null}
      {program.published ? (
        <Section title="Provoz programu" hint={program.status === 'active' ? 'Program běží.' : program.status === 'ending' ? `Program končí ${when(program.endsAt)}. Do té doby jdou vybírat odměny, body už nepřibývají novým členům.` : 'Program je vypnutý. Pokladna karty nenačítá, zákazníkům se nic nesmazalo.'}>
          <div className="flex flex-wrap items-center gap-3">
            {program.status !== 'active' ? <Btn tone="main" busy={task.busy === 'active'} onClick={() => status('active')}>Zapnout program</Btn> : <Btn busy={task.busy === 'off'} onClick={() => { if (confirm('Vypnout program? Pokladna přestane karty načítat. Kdykoli ho zapnete zpátky.')) void status('off'); }}>Vypnout</Btn>}
            {program.status === 'active' ? <span className="flex items-center gap-2 text-sm"><Btn busy={task.busy === 'ending'} onClick={() => { if (confirm(`Ukončit program? Zákazníkům napíšeme, že odměny mohou vybrat ještě ${days || 30} dní.`)) void status('ending'); }}>Ukončit natrvalo</Btn><span>za</span><Num inline label="Lhůta" min={7} max={365} value={days} onChange={setDays} unit="dní" /></span> : null}
          </div>
        </Section>
      ) : null}
      {task.note}
    </>
  );
}

function Terms() {
  const { draft, change, program } = useAdmin();
  const [show, setShow] = useState(false);
  const op = draft.terms.operator;
  const set = (p: Partial<typeof draft.terms>) => change((d) => ({ ...d, terms: { ...d.terms, ...p } }));
  return (
    <Section title="Provozovatel a podmínky" hint="Podmínky i zásady ochrany údajů píšeme podle vašeho nastavení. Mění se spolu s ním." action={<Btn onClick={() => setShow(true)}>Přečíst podmínky</Btn>}>
      <div className="grid sm:grid-cols-2 gap-4">
        <Text label="Firma nebo jméno" value={op.name} onChange={(name) => set({ operator: { ...op, name } })} />
        <Text label="IČO" value={op.ico} inputMode="numeric" onChange={(ico) => set({ operator: { ...op, ico } })} />
        <Text label="Sídlo" value={op.address} onChange={(address) => set({ operator: { ...op, address } })} />
        <Text label="E-mail pro zákazníky" type="email" value={op.email} path="terms.operator.email" onChange={(email) => set({ operator: { ...op, email } })} />
        <Text label="Doplnit do podmínek" className="sm:col-span-2" rows={3} maxLength={5000} value={draft.terms.extra} onChange={(extra) => set({ extra })} />
        <Text label="Doplnit do ochrany údajů" className="sm:col-span-2" rows={2} maxLength={5000} value={draft.terms.privacyExtra} onChange={(privacyExtra) => set({ privacyExtra })} />
      </div>
      <Toggle label="Použít vlastní podmínky místo našich" hint="Za obsah pak odpovídáte sami." checked={!!draft.terms.custom} onChange={(on) => set({ custom: on ? programTerms(draft, { slug: program.slug ?? '' }, 'cs').map((s) => [s.h, ...s.p, ...(s.li ?? []).map((l) => `- ${l}`)].join('\n')).join('\n\n') : '' })}>
        <textarea aria-label="Vlastní podmínky" rows={14} maxLength={30_000} value={draft.terms.custom} onChange={(e) => set({ custom: e.target.value })} className={inputClass} />
      </Toggle>
      {show ? <Dialog title="Podmínky programu" wide onClose={() => setShow(false)}><div className="space-y-4 text-sm select-text">{draft.terms.custom ? <p className="whitespace-pre-line">{draft.terms.custom}</p> : programTerms(draft, { slug: program.slug ?? '' }, 'cs').map((s) => <div key={s.h}><h4 className="font-semibold">{s.h}</h4>{s.p.map((p, i) => <p key={i} className="mt-1">{p}</p>)}{s.li ? <ul className="list-disc pl-5 mt-1">{s.li.map((l) => <li key={l}>{l}</li>)}</ul> : null}</div>)}</div></Dialog> : null}
    </Section>
  );
}

function Till() {
  const { draft, change } = useAdmin();
  return (
    <Section title="Pokladna a bezpečnost">
      <div className="grid sm:grid-cols-2 gap-4">
        <Num label="Zapomenutou kartu jde připsat do" unit="hodin" max={720} value={draft.lateAttachHours} onChange={(v) => change((d) => ({ ...d, lateAttachHours: v ?? 24 }))} />
        <Num label="Bez PINu jde za den upravit nejvýš" unit={draft.mode === 'points' ? 'bodů' : 'razítek'} value={draft.adjustPinLimit} onChange={(v) => change((d) => ({ ...d, adjustPinLimit: v ?? 0 }))} hint="Víc bodů, sloučení karet, převod stavu a export chtějí PIN vedoucího. Nastavíte ho v Nastavení, Pokročilé, Soukromí zisku." />
        <Num label="Smazat kartu bez nákupu po" unit="měsících" min={12} max={120} value={draft.retentionMonths} onChange={(v) => change((d) => ({ ...d, retentionMonths: v || 36 }))} hint="Zákazníkovi předem napíšeme." />
        <Num label="Přepočet: 1 razítko" unit="bodů" int={false} min={0.01} max={100_000} value={draft.stampValue} onChange={(v) => change((d) => ({ ...d, stampValue: v || 10 }))} hint="Použije se jen při přechodu mezi body a razítky." />
      </div>
      <div className="mt-3"><Toggle label="Doklady v zákaznickém účtu" hint="Po zveřejnění uvidí přihlášení zákazníci v historii karty i starší doklady ze všech zapojených prodejen. Vypnutím je opět skryjete." checked={!!draft.showReceipts} onChange={(showReceipts) => change((d) => ({ ...d, showReceipts }))} /></div>
      <div className="mt-3"><Toggle label="Měnící se QR kód" hint="QR se každých 45 vteřin obnoví, takže vyfocený nefunguje. Číslo karty a čárový kód jen sbírají body; odměnu bez QR potvrdí PIN vedoucího." checked={draft.dynamicQr} onChange={(dynamicQr) => change((d) => ({ ...d, dynamicQr }))} /></div>
    </Section>
  );
}

function Physical() {
  const { act } = useAdmin();
  const [n, setN] = useState<number | null>(100);
  const [list, setList] = useState('');
  const task = useTask();
  return (
    <Section title="Plastové karty a klíčenky" hint="Čísla předejte tiskárně jako EAN-13. Kartu zákazníkovi spárujete na pokladně prvním načtením.">
      <div className="flex flex-wrap items-center gap-2 text-sm"><Num inline label="Počet karet" min={1} max={1000} value={n} onChange={setN} unit="nových čísel" /><Btn busy={task.busy === 'gen'} onClick={() => task.run('gen', async () => { const r = await act<{ filename: string; csv: string }>('physical.generate', { count: n || 100 }); download(r.filename, r.csv); return 'Čísla jsou v souboru CSV.'; })}>Vygenerovat</Btn></div>
      <details className="mt-3"><summary className="min-h-[44px] flex items-center cursor-pointer text-sm font-medium">Mám už vytištěné karty</summary>
        <textarea aria-label="Čísla karet" rows={4} placeholder="Jedno číslo na řádek" value={list} onChange={(e) => setList(e.target.value)} className={inputClass} />
        <Btn className="mt-2" busy={task.busy === 'imp'} disabled={!list.trim()} onClick={() => task.run('imp', async () => { const r = await act<{ added: number; invalid: string[]; taken: string[] }>('physical.import', { numbers: list.split(/[\s,;]+/).filter(Boolean) }); setList(r.invalid.join('\n')); return `Přidáno ${r.added}.${r.taken.length ? ` ${r.taken.length} už v systému je.` : ''}${r.invalid.length ? ` ${r.invalid.length} nejde použít: číslo musí být EAN-13 a začínat 29.` : ''}`; })}>Přidat čísla</Btn></details>
      {task.note}
    </Section>
  );
}

function Versions() {
  const { run, act, program } = useAdmin();
  const [v, setV] = useState<{ version: number; at: string; note: string; source: string; changedRules: string[] }[] | null>(null);
  const task = useTask();
  useEffect(() => { run<{ versions: NonNullable<typeof v> }>('program.versions').then((r) => setV(r.versions), () => setV([])); }, [run, program.version]);
  return (
    <Section title="Publikované verze">
      {!v ? <Empty>Načítám…</Empty> : !v.length ? <Empty>Program jste zatím nepublikovali.</Empty> : <ul className="divide-y divide-gray-200 dark:divide-gray-700">{v.map((x) => <li key={x.version} className="flex items-center justify-between gap-3 py-2"><div className="min-w-0 text-sm"><p className="font-medium">Verze {x.version}{x.version === program.version ? ' (platí)' : ''}{x.note ? `, ${x.note}` : ''}</p><p className={mutedClass}>{when(x.at, true)}{x.source === 'mcp' ? ', přes Claude' : ''}{x.changedRules.length ? `, změna: ${x.changedRules.join(', ')}` : ''}</p></div>{x.version !== program.version || program.unpublishedChanges ? <Btn busy={task.busy === String(x.version)} onClick={() => { if (confirm(`Vrátit koncept na verzi ${x.version}? Zákazníci změnu uvidí až po publikování.`)) void task.run(String(x.version), async () => { await act<{ program: ProgramView }>('program.revert', { version: x.version }); return `Koncept je na verzi ${x.version}.`; }); }}>Vrátit</Btn> : null}</li>)}</ul>}
      {task.note}
    </Section>
  );
}

interface AuditRow { id: string; at: string; sourceLabel: string; detail: string; alert?: boolean; action: string }
function Audit() {
  const { run } = useAdmin();
  const [kind, setKind] = useState<'all' | 'alerts' | 'adjust'>('all');
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [end, setEnd] = useState(false);
  const load = useCallback((before?: string) => run<{ rows: AuditRow[] }>('audit.list', { limit: 30, ...(kind === 'alerts' ? { alerts: true } : kind === 'adjust' ? { action: 'card.adjust' } : {}), ...(before ? { before } : {}) }).then((r) => { setRows((x) => (before && x ? [...x, ...r.rows] : r.rows)); setEnd(r.rows.length < 30); }, () => setRows([])), [run, kind]);
  useEffect(() => { setRows(null); void load(); }, [load]);
  return (
    <Section title="Historie změn" action={<select aria-label="Co ukázat" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={`${inputClass} !w-auto`}><option value="all">Všechno</option><option value="alerts">Podezřelé</option><option value="adjust">Ruční úpravy bodů</option></select>}>
      {!rows ? <Empty>Načítám…</Empty> : !rows.length ? <Empty>Nic tu není.</Empty> : <ul className="divide-y divide-gray-200 dark:divide-gray-700 text-sm">{rows.map((r) => <li key={r.id} className="py-2"><p className={r.alert ? 'text-red-800 dark:text-red-300 font-medium' : ''}>{r.detail}</p><p className={mutedClass}>{when(r.at, true)}, {r.sourceLabel}</p></li>)}</ul>}
      {rows?.length && !end ? <Btn className="mt-3" onClick={() => load(rows[rows.length - 1].at)}>Starší</Btn> : null}
    </Section>
  );
}

function Exports() {
  const { run, draft, change, program } = useAdmin();
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [secret, setSecret] = useState(false);
  const task = useTask();
  return (
    <>
      <Section title="Podklad pro účetní" hint="Vydané, uplatněné a propadlé body a poskytnuté slevy po měsících.">
        <div className="grid grid-cols-2 sm:grid-cols-[10rem_10rem_auto] gap-3 items-end"><Text type="date" label="Od" value={from} onChange={setFrom} /><Text type="date" label="Do" value={to} onChange={setTo} /><Btn busy={task.busy === 'acc'} onClick={() => task.run('acc', async () => { const r = await run<{ rows: { ruleDiscounts: number; rewardDiscounts: number }[]; filename: string; csv: string }>('accounting', { from, to }); download(r.filename, r.csv); return `Slevy celkem ${kc(r.rows.reduce((s, x) => s + x.ruleDiscounts + x.rewardDiscounts, 0))}.`; })}>Stáhnout CSV</Btn></div>
        {task.note}
      </Section>
      <Section title="Napojení na vlastní systém" hint="Na adresu pošleme podepsanou zprávu, když vznikne karta, přibudou body nebo se vybere odměna.">
        <Text label="Adresa webhooku" value={draft.webhook.url} path="webhook.url" placeholder="https://" onChange={(url) => change((d) => ({ ...d, webhook: { url } }))} />
        {draft.webhook.url ? <div className="mt-3 text-sm"><p>Podpis je v hlavičce X-Uctarna-Signature (HMAC-SHA256). Klíč:</p>{secret ? <code className="block mt-1 break-all select-text">{program.webhookSecret}</code> : <Btn tone="text" onClick={() => setSecret(true)}>Ukázat klíč</Btn>}</div> : null}
      </Section>
    </>
  );
}

export function Setup() {
  return <div className="space-y-6"><StoresAndStatus /><Terms /><Till /><Physical /><Exports /><Versions /><Audit /></div>;
}
