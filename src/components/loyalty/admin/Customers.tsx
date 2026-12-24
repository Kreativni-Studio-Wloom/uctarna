'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type { CustomerRow } from '@/lib/loyalty/server/actions';
import { formatBalance } from '@/lib/loyalty/config';
import { formatCardNumber } from '@/lib/loyalty/codes';
import { download, kc, useAdmin, when } from './data';
import { FileBtn } from './Rules';
import { Btn, Check, Dialog, Empty, inputClass, mutedClass, Num, Pick, Section, Text, useTask } from './ui';

type Sort = 'newest' | 'lastPurchase' | 'name' | 'balance' | 'spent';
type Filter = 'all' | 'active' | 'inactive' | 'blocked' | 'marketing' | 'unverified';
export const SOURCE: Record<string, string> = { web: 'web', pos: 'pokladna', import: 'import', physical: 'plastová karta' };

export function Customers() {
  const { run, draft, act } = useAdmin();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  const [filter, setFilter] = useState<Filter>('all');
  const [tierId, setTier] = useState('');
  const [list, setList] = useState<{ rows: CustomerRow[]; cursor: string | null; total?: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'new' | 'import' | null>(null);
  const task = useTask();
  const { setError } = task;
  const load = useCallback(async (cursor?: string) => {
    try {
      const r = await run<{ rows: CustomerRow[]; cursor: string | null; total?: number }>('customer.list', { q, sort, filter, ...(tierId ? { tierId } : {}), ...(cursor ? { cursor } : {}) });
      setList((l) => (cursor && l ? { ...r, rows: [...l.rows, ...r.rows] } : r));
    } catch (e) { setError((e as Error).message); }
  }, [run, q, sort, filter, tierId, setError]);
  useEffect(() => { const t = setTimeout(() => void load(), q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  const csv = (marketingOnly: boolean) => task.run('csv', async () => { const r = await run<{ filename: string; csv: string }>('customer.export', { marketingOnly }); download(r.filename, r.csv); });
  return (
    <div className="space-y-6">
      <Section title={`Zákazníci${list?.total !== undefined ? ` (${list.total.toLocaleString('cs-CZ')})` : ''}`} action={<div className="flex flex-wrap gap-2"><Btn onClick={() => setDialog('import')}>Import</Btn><Btn busy={task.busy === 'csv'} onClick={() => csv(false)}>Export CSV</Btn><Btn tone="main" onClick={() => setDialog('new')}>Nový zákazník</Btn></div>}>
        <div className="grid sm:grid-cols-[1fr_auto_auto_auto] gap-2 mb-4">
          <input type="search" aria-label="Hledat" placeholder="Jméno, telefon, e-mail nebo číslo karty" value={q} onChange={(e) => setQ(e.target.value)} className={inputClass} />
          <Pick inline label="Filtr" value={filter} onChange={setFilter} options={[{ id: 'all', label: 'Všichni' }, { id: 'active', label: 'Chodí (60 dní)' }, { id: 'inactive', label: 'Přestali chodit' }, { id: 'marketing', label: 'Chtějí novinky' }, { id: 'unverified', label: 'Bez potvrzeného e-mailu' }, { id: 'blocked', label: 'Zablokovaní' }]} />
          {draft.tiers.length ? <Pick inline label="Úroveň" value={tierId} onChange={setTier} options={[{ id: '', label: 'Všechny úrovně' }, ...draft.tiers.map((t) => ({ id: t.id, label: t.name }))]} /> : null}
          <Pick inline label="Řazení" value={sort} onChange={setSort} options={[{ id: 'newest', label: 'Nejnovější' }, { id: 'lastPurchase', label: 'Poslední nákup' }, { id: 'name', label: 'Jméno' }, { id: 'balance', label: draft.mode === 'points' ? 'Nejvíc bodů' : 'Nejvíc razítek' }, { id: 'spent', label: 'Největší útrata' }]} />
        </div>
        {task.note}
        {!list ? <Empty>Načítám…</Empty> : !list.rows.length ? <Empty>{q || filter !== 'all' || tierId ? 'Nikdo neodpovídá.' : 'Zatím nikdo. Vytiskněte QR kód na pult, první karty přibudou samy.'}</Empty> : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {list.rows.map((c) => (
              <li key={c.id}><button type="button" onClick={() => setOpen(c.id)} className="w-full py-3 grid grid-cols-[1fr_auto] sm:grid-cols-[1.4fr_1fr_1fr_auto] gap-x-4 gap-y-0.5 text-left items-center">
                <span className="min-w-0"><span className="block font-medium truncate">{c.name || 'Bez jména'}{c.status === 'blocked' ? <span className="text-red-700 dark:text-red-400 font-normal"> zablokovaná</span> : null}</span><span className={`${mutedClass} block truncate`}>{c.email || c.phone || formatCardNumber(c.number)}</span></span>
                <span className={`${mutedClass} hidden sm:block`}>{c.lastPurchaseAt ? `nákup ${when(c.lastPurchaseAt)}` : 'zatím bez nákupu'}</span>
                <span className={`${mutedClass} hidden sm:block tabular-nums`}>{kc(c.spent)}{c.tier ? `, ${c.tier}` : ''}</span>
                <span className="font-semibold tabular-nums text-right">{formatBalance(c.balance, c.unit)}</span>
              </button></li>
            ))}
          </ul>
        )}
        {list?.cursor ? <div className="pt-4"><Btn busy={task.busy === 'more'} onClick={() => task.run('more', () => load(list.cursor!))}>Další zákazníci</Btn></div> : null}
      </Section>
      {open ? <Detail id={open} onClose={() => { setOpen(null); void load(); }} /> : null}
      {dialog === 'new' ? <NewCustomer onClose={() => { setDialog(null); void load(); }} /> : null}
      {dialog === 'import' ? <Import onClose={() => { setDialog(null); void load(); }} act={act} /> : null}
    </div>
  );
}

interface Tx { id: string; at: string; type: string; delta: number; amount: number; storeName: string; receiptNo: string | null; note: string; discounts: { name: string; amount: number }[]; reversedAt: string | null; reverseReason: string | null; unit: 'points' | 'stamps' }
interface DetailData { customer: CustomerRow; birthday?: string | null; history: Tx[]; audit: { at: string; sourceLabel: string; detail: string; alert?: boolean }[] }
const TX: Record<string, string> = { purchase: 'Nákup', adjust: 'Ruční úprava', welcome: 'Vítací bonus', birthday: 'Narozeniny', referral: 'Doporučení', expire: 'Propadlo', import: 'Počáteční stav', merge: 'Sloučení karet', refund: 'Vratka' };

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const { run, act } = useAdmin();
  const [d, setD] = useState<DetailData | null>(null);
  const [mode, setMode] = useState<'adjust' | 'block' | 'merge' | 'birthday' | null>(null);
  const [born, setBorn] = useState('');
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [mq, setMq] = useState('');
  const [found, setFound] = useState<CustomerRow[]>([]);
  const [invite, setInvite] = useState('');
  const task = useTask();
  const { setError } = task;
  const load = useCallback(() => run<DetailData>('customer.get', { cardId: id }).then(setD, (e) => setError((e as Error).message)), [run, id, setError]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (mode !== 'merge' || mq.trim().length < 3) { setFound([]); return; } const t = setTimeout(() => run<{ rows: CustomerRow[] }>('customer.list', { q: mq }).then((r) => setFound(r.rows.filter((x) => x.id !== id)), () => undefined), 300); return () => clearTimeout(t); }, [mode, mq, run, id]);
  const go = (key: string, action: string, args: object, msg: string) => task.run(key, async () => { await act(action, { cardId: id, ...args }); setMode(null); setReason(''); setDelta(''); await load(); return msg; });
  const c = d?.customer;
  return (
    <Dialog title={c?.name || 'Zákazník'} wide onClose={onClose}>
      {!c || !d ? task.note ?? <Empty>Načítám…</Empty> : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-3"><p className="text-3xl font-bold tabular-nums">{formatBalance(c.balance, c.unit)}</p><p className={mutedClass}>{c.purchases} nákupů, {kc(c.spent)}, ušetřeno {kc(c.saved)}</p></div>
          <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-sm select-text">
            {[['E-mail', c.email ? `${c.email}${c.verified ? '' : ' (nepotvrzený)'}` : '–'], ['Telefon', c.phone || '–'], ['Číslo karty', formatCardNumber(c.number)], ['Úroveň', c.tier ?? '–'], ['Založeno', `${when(c.createdAt)}, ${SOURCE[c.source.type] ?? c.source.type}`], ['Novinky', c.marketing ? 'chce dostávat' : 'nechce']].map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-1.5 border-b border-gray-100 dark:border-gray-700"><dt className="text-gray-600 dark:text-gray-400">{k}</dt><dd className="text-right break-all">{v}</dd></div>)}
          </dl>
          {c.blockedReason ? <p className="text-sm text-red-700 dark:text-red-400">Zablokováno: {c.blockedReason}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Btn onClick={() => setMode(mode === 'adjust' ? null : 'adjust')}>Upravit {c.unit === 'points' ? 'body' : 'razítka'}</Btn>
            {!c.hasAccount ? <Btn busy={task.busy === 'invite'} onClick={() => task.run('invite', async () => { const r = await run<{ url: string; sent: boolean }>('customer.invite', { cardId: id }); setInvite(r.url); return r.sent ? 'Odkaz na kartu jsme poslali e-mailem.' : 'Odkaz pošlete zákazníkovi sami.'; })}>Poslat odkaz na kartu</Btn> : null}
            <Btn onClick={() => { if (confirm('Vydat nový kód? Starý kód i uložený obrázek karty přestanou platit.')) void go('reissue', 'customer.reissue', {}, 'Karta má nový kód.'); }}>Nový kód</Btn>
            <Btn onClick={() => setMode(mode === 'merge' ? null : 'merge')}>Sloučit</Btn>
            <Btn onClick={() => { setBorn(d.birthday ? d.birthday.split('-').reverse().map(Number).join('. ') + '.' : ''); setMode(mode === 'birthday' ? null : 'birthday'); }}>Narozeniny</Btn>
            {c.status === 'blocked' ? <Btn onClick={() => go('block', 'customer.block', { blocked: false }, 'Karta zase funguje.')}>Odblokovat</Btn> : <Btn onClick={() => setMode(mode === 'block' ? null : 'block')}>Zablokovat</Btn>}
            <Btn tone="danger" onClick={() => { if (prompt('Karta zanikne a osobní údaje se smažou. Částky nákupů zůstanou bez jména. Pro potvrzení napište SMAZAT') === 'SMAZAT') void task.run('erase', async () => { await act('customer.erase', { cardId: id }); onClose(); }); }}>Smazat</Btn>
          </div>
          {invite ? <input readOnly value={invite} aria-label="Odkaz na kartu" onFocus={(e) => e.target.select()} className={inputClass} /> : null}
          {mode === 'adjust' ? <form className="grid sm:grid-cols-[8rem_1fr_auto] gap-3 items-end" onSubmit={(e) => { e.preventDefault(); void go('adjust', 'customer.adjust', { delta: Number(delta.replace(/\s/g, '').replace('−', '-')), reason }, 'Stav je upravený.'); }}><Text label="O kolik" value={delta} inputMode="text" placeholder="+20 / -20" onChange={setDelta} /><Text label="Důvod (uvidí se v historii změn)" value={reason} maxLength={300} onChange={setReason} /><Btn type="submit" tone="main" busy={task.busy === 'adjust'} disabled={!/^[+\-−]?\d+$/.test(delta.trim()) || reason.trim().length < 3}>Upravit</Btn></form> : null}
          {mode === 'birthday' ? <form className="grid sm:grid-cols-[1fr_auto] gap-3 items-end" onSubmit={(e) => { e.preventDefault(); void go('birthday', 'customer.birthday', { birthday: monthDay(born) }, born.trim() ? 'Datum je opravené.' : 'Datum je smazané.'); }}><Text label="Den a měsíc narození, prázdné smaže" value={born} inputMode="text" placeholder="24. 12." onChange={setBorn} /><Btn type="submit" tone="main" busy={task.busy === 'birthday'} disabled={!!born.trim() && !monthDay(born)}>Uložit</Btn></form> : null}
          {mode === 'block' ? <form className="grid sm:grid-cols-[1fr_auto] gap-3 items-end" onSubmit={(e) => { e.preventDefault(); void go('block', 'customer.block', { blocked: true, reason }, 'Karta je zablokovaná.'); }}><Text label="Důvod (zákazník ho uvidí)" value={reason} maxLength={200} onChange={setReason} /><Btn type="submit" tone="main" busy={task.busy === 'block'}>Zablokovat</Btn></form> : null}
          {mode === 'merge' ? <div><Text label="Připojit k téhle kartě druhou kartu stejného zákazníka" value={mq} placeholder="Jméno, telefon nebo číslo karty" onChange={setMq} />{found.map((x) => <button key={x.id} type="button" onClick={() => { if (confirm(`Sloučit kartu ${x.name} (${formatBalance(x.balance, x.unit)}) do karty ${c.name}? Nejde to vrátit.`)) void task.run('merge', async () => { await act('customer.merge', { fromId: x.id, intoId: id }); setMode(null); setMq(''); await load(); return 'Karty jsou sloučené.'; }); }} className="w-full flex justify-between gap-4 py-2 text-sm text-left border-b border-gray-200 dark:border-gray-700"><span>{x.name}, {x.email || x.phone || x.number}</span><span>{formatBalance(x.balance, x.unit)}</span></button>)}</div> : null}
          {task.note}
          <div><h4 className="font-semibold mb-1">Historie</h4>{d.history.length ? <ul className="divide-y divide-gray-200 dark:divide-gray-700 text-sm">{d.history.map((t) => <li key={t.id} className="grid grid-cols-[1fr_auto] gap-x-4 py-2"><span className={t.reversedAt ? 'line-through' : ''}>{TX[t.type] ?? t.type}{t.amount ? ` ${kc(t.amount)}` : ''}{t.note ? `: ${t.note}` : ''}</span><span className={`tabular-nums font-medium ${t.reversedAt ? 'line-through' : ''}`}>{t.delta > 0 ? '+' : ''}{t.delta}</span><span className={`${mutedClass} col-span-2`}>{when(t.at, true)}{t.storeName ? `, ${t.storeName}` : ''}{t.receiptNo ? `, doklad ${t.receiptNo}` : ''}{t.discounts?.length ? `, ${t.discounts.map((x) => `${x.name} −${kc(x.amount)}`).join(', ')}` : ''}{t.reversedAt ? `, zrušeno: ${t.reverseReason}` : ''}</span></li>)}</ul> : <Empty>Zatím nic.</Empty>}</div>
          {d.audit.length ? <details><summary className="min-h-[44px] flex items-center cursor-pointer text-sm font-medium">Změny karty ({d.audit.length})</summary><ul className="text-sm space-y-2">{d.audit.map((a, i) => <li key={i}><span className={mutedClass}>{when(a.at, true)}, {a.sourceLabel}</span><br />{a.detail}</li>)}</ul></details> : null}
        </>
      )}
    </Dialog>
  );
}

/** „24. 12.“ → 12-24; nesmysl = null */
function monthDay(s: string): string | null {
  const m = /^\s*(\d{1,2})\s*\.\s*(\d{1,2})\s*\.?\s*$/.exec(s);
  if (!m) return null;
  const [d, mo] = [Number(m[1]), Number(m[2])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(2024, mo, 0).getDate() ? `${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
}

function NewCustomer({ onClose }: { onClose: () => void }) {
  const { act, draft } = useAdmin();
  const [f, setF] = useState({ name: '', email: '', phone: '', number: '' });
  const [initial, setInitial] = useState<number | null>(0);
  const [done, setDone] = useState<{ inviteUrl: string; sent: boolean } | null>(null);
  const task = useTask();
  if (done) return <Dialog title="Karta je založená" onClose={onClose} footer={<Btn tone="main" onClick={onClose}>Hotovo</Btn>}><p>{done.sent ? 'Odkaz na kartu jsme poslali e-mailem.' : 'Pošlete zákazníkovi tenhle odkaz, kartu si otevře v telefonu:'}</p><input readOnly value={done.inviteUrl} aria-label="Odkaz na kartu" onFocus={(e) => e.target.select()} className={inputClass} /></Dialog>;
  return (
    <Dialog title="Nový zákazník" onClose={onClose} footer={<><Btn onClick={onClose}>Zrušit</Btn><Btn tone="main" busy={!!task.busy} disabled={!f.name.trim()} onClick={() => task.run('new', async () => setDone(await act<{ inviteUrl: string; sent: boolean }>('customer.create', { name: f.name, email: f.email, phone: f.phone, initialBalance: initial ?? 0, ...(f.number.trim() ? { number: f.number } : {}) })))}>Založit kartu</Btn></>}>
      <Text label="Jméno" value={f.name} maxLength={80} onChange={(name) => setF({ ...f, name })} />
      <Text label="E-mail" type="email" value={f.email} onChange={(email) => setF({ ...f, email })} hint="Pošleme odkaz na kartu. Podmínky zákazník potvrdí sám." />
      <Text label="Telefon" type="tel" value={f.phone} onChange={(phone) => setF({ ...f, phone })} />
      <div className="grid grid-cols-2 gap-4"><Num label={draft.mode === 'points' ? 'Počáteční body' : 'Počáteční razítka'} value={initial} max={100_000} onChange={setInitial} hint="Z papírové kartičky" /><Text label="Číslo plastové karty" inputMode="numeric" value={f.number} maxLength={20} onChange={(number) => setF({ ...f, number })} /></div>
      {task.note}
    </Dialog>
  );
}

function Import({ onClose, act }: { onClose: () => void; act: ReturnType<typeof useAdmin>['act'] }) {
  const [csv, setCsv] = useState('');
  const [name, setName] = useState('');
  const [ok, setOk] = useState(false);
  const [invite, setInvite] = useState(true);
  const [r, setR] = useState<{ dryRun: boolean; valid?: number; created?: number; remaining?: number; errors: { row: number; message: string }[] } | null>(null);
  const task = useTask();
  const send = (dryRun: boolean, text = csv) => task.run(dryRun ? 'check' : 'go', async () => { setR(await act<NonNullable<typeof r>>('customer.import', { csv: text, confirmConsent: true, invite, dryRun })); });
  return (
    <Dialog title="Import zákazníků" onClose={onClose} footer={r && !r.dryRun ? <Btn tone="main" onClick={onClose}>Hotovo</Btn> : <><Btn onClick={onClose}>Zrušit</Btn><Btn tone="main" busy={task.busy === 'go'} disabled={!r?.valid || !ok} onClick={() => send(false)}>{r?.valid ? `Importovat ${r.valid}` : 'Importovat'}</Btn></>}>
      <p className="text-sm">Soubor CSV se sloupci Jméno, E-mail nebo Telefon a volitelně {`Body`}. Nejvýš 500 řádků.</p>
      <div className="flex items-center gap-3"><FileBtn accept=".csv,text/csv,text/plain" onFile={(f) => { setName(f.name); setR(null); void f.text().then((t) => { setCsv(t); void send(true, t); }); }}>Vybrat soubor</FileBtn><span className={mutedClass}>{name}</span></div>
      {r ? r.dryRun ? <p className="font-medium">V pořádku {r.valid} řádků{r.errors.length ? `, ${r.errors.length} s chybou se přeskočí` : ''}.</p> : <p className="font-medium">Založeno {r.created} karet.{r.remaining ? ` Zbývá ${r.remaining}, spusťte import znovu.` : ''}</p> : null}
      {r?.errors.length ? <ul className="text-sm max-h-40 overflow-y-auto">{r.errors.map((e, i) => <li key={i}>Řádek {e.row}: {e.message}</li>)}</ul> : null}
      <Check label="Zákazníci s předáním údajů do věrnostního programu souhlasili" checked={ok} onChange={setOk} />
      <Check label="Poslat jim e-mailem odkaz na kartu" checked={invite} onChange={setInvite} />
      <p className={mutedClass}>Souhlas s novinkami se neimportuje. Zákazník ho dá sám u karty.</p>
      {task.note}
    </Dialog>
  );
}
