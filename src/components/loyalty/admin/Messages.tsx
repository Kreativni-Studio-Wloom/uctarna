'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type { CampaignDoc, CampaignInput } from '@/lib/loyalty/server/campaigns';
import { useAuth } from '@/contexts/AuthContext';
import { useAdmin, when } from './data';
import { Btn, Check, Dialog, Empty, Field, inputClass, mutedClass, Num, Pick, Section, Text, Toggle, useTask } from './ui';

type Seg = CampaignInput['segment'];
const SEGMENTS: { id: Seg['type']; label: string }[] = [{ id: 'all', label: 'Všem, kdo chtějí novinky' }, { id: 'inactive', label: 'Kdo dlouho nepřišel' }, { id: 'active', label: 'Kdo teď chodí' }, { id: 'new', label: 'Novým zákazníkům' }, { id: 'near_reward', label: 'Kdo má blízko k odměně' }, { id: 'tier', label: 'Jedné úrovni' }, { id: 'store', label: 'Zákazníkům jedné prodejny' }];
const STATUS: Record<CampaignDoc['status'], string> = { scheduled: 'Naplánováno', sending: 'Odesílá se', sent: 'Odesláno', cancelled: 'Zastaveno' };
const blank: CampaignInput = { subject: '', message: '', buttonLabel: '', buttonUrl: '', channels: ['email', 'push'], segment: { type: 'all', days: 30, tierId: null, storeId: null }, sendOn: null };

function Compose({ onClose }: { onClose: () => void }) {
  const { act, run, draft, stores, program } = useAdmin();
  const { user } = useAuth();
  const [c, setC] = useState(blank);
  const [aud, setAud] = useState<{ consented: number; recipients: number; withEmail: number } | null>(null);
  const [sure, setSure] = useState(false);
  const task = useTask();
  const set = (p: Partial<CampaignInput>) => { setSure(false); setC((x) => ({ ...x, ...p })); };
  const seg = (p: Partial<Seg>) => set({ segment: { ...c.segment, ...p } });
  const key = JSON.stringify(c.segment);
  useEffect(() => { setAud(null); const t = setTimeout(() => run<typeof aud>('campaign.audience', { segment: JSON.parse(key) }).then(setAud, () => undefined), 250); return () => clearTimeout(t); }, [key, run]);
  const people = aud?.recipients ?? 0;
  const send = () => (sure ? task.run('send', async () => { await act('campaign.send', { campaign: c }); onClose(); }) : setSure(true));
  const ready = c.subject.trim().length >= 3 && c.message.trim().length >= 5 && c.channels.length > 0 && people > 0;
  return (
    <Dialog title="Nová zpráva" wide onClose={onClose} footer={<><Btn onClick={onClose}>Zrušit</Btn><Btn tone="main" busy={task.busy === 'send'} disabled={!ready} onClick={send}>{sure ? `Ano, ${c.sendOn ? 'naplánovat' : 'odeslat'} ${people} lidem` : c.sendOn ? 'Naplánovat' : 'Odeslat'}</Btn></>}>
      <div className="grid sm:grid-cols-2 gap-4">
        <Pick label="Komu" value={c.segment.type} onChange={(type) => seg({ type })} options={SEGMENTS.filter((s) => (s.id !== 'tier' || draft.tiers.length) && (s.id !== 'store' || program.storeIds.length > 1))} />
        {['inactive', 'active', 'new'].includes(c.segment.type) ? <Num label={c.segment.type === 'inactive' ? 'Nepřišel aspoň' : 'Za posledních'} unit="dní" min={1} max={720} value={c.segment.days} onChange={(d) => seg({ days: d || 30 })} /> : null}
        {c.segment.type === 'tier' ? <Pick label="Úroveň" value={c.segment.tierId ?? ''} onChange={(tierId) => seg({ tierId: tierId || null })} options={[{ id: '', label: 'Vyberte…' }, ...draft.tiers.map((t) => ({ id: t.id, label: t.name }))]} /> : null}
        {c.segment.type === 'store' ? <Pick label="Prodejna" value={c.segment.storeId ?? ''} onChange={(storeId) => seg({ storeId: storeId || null })} options={[{ id: '', label: 'Vyberte…' }, ...stores.filter((s) => program.storeIds.includes(s.id)).map((s) => ({ id: s.id, label: s.name }))]} /> : null}
      </div>
      <p className="text-sm" aria-live="polite">{aud ? `Dostane ${aud.recipients} lidí, e-mailem ${aud.withEmail}. Se zprávami souhlasí celkem ${aud.consented} zákazníků.` : 'Počítám příjemce…'}</p>
      <Text label="Předmět" value={c.subject} maxLength={120} onChange={(subject) => set({ subject })} />
      <Text label="Zpráva" value={c.message} rows={6} maxLength={3000} onChange={(message) => set({ message })} hint="Prázdný řádek odděluje odstavce. Označení „obchodní sdělení“, vaše údaje a odhlášení doplníme." />
      <div className="grid sm:grid-cols-2 gap-4"><Text label="Tlačítko" placeholder="Otevřít kartu" value={c.buttonLabel} maxLength={40} onChange={(buttonLabel) => set({ buttonLabel })} /><Text label="Kam vede" placeholder="Na kartu zákazníka" value={c.buttonUrl} onChange={(buttonUrl) => set({ buttonUrl })} /></div>
      <div className="grid sm:grid-cols-2 gap-4"><Field label="Jak poslat">{() => <div>{([['email', 'E-mail'], ['push', 'Upozornění v telefonu']] as const).map(([id, l]) => <Check key={id} label={l} checked={c.channels.includes(id)} onChange={(on) => set({ channels: on ? [...c.channels, id] : c.channels.filter((x) => x !== id) })} />)}</div>}</Field><Text label="Kdy" type="date" value={c.sendOn ?? ''} onChange={(v) => set({ sendOn: v || null })} hint="Prázdné = hned. Naplánované odcházejí ráno." /></div>
      <Btn disabled={!user?.email || c.subject.trim().length < 3 || c.message.trim().length < 5} busy={task.busy === 'test'} onClick={() => task.run('test', async () => { await act('campaign.test', { campaign: c, to: user!.email }); return `Zkouška odešla na ${user!.email}.`; })}>Poslat zkoušku sobě</Btn>
      {task.note}
    </Dialog>
  );
}

export function Messages() {
  const { run, act, draft, change, program } = useAdmin();
  const [list, setList] = useState<{ campaigns: CampaignDoc[]; left: number } | null>(null);
  const [open, setOpen] = useState(false);
  const task = useTask();
  const { setError } = task;
  const load = useCallback(() => run<{ campaigns: CampaignDoc[]; left: number }>('campaign.list').then(setList, (e) => setError((e as Error).message)), [run, setError]);
  useEffect(() => { void load(); }, [load]);
  const sending = list?.campaigns.some((c) => c.status === 'sending');
  useEffect(() => { if (!sending) return; const t = setInterval(load, 4000); return () => clearInterval(t); }, [sending, load]);
  return (
    <div className="space-y-6">
      <Section title="Zprávy zákazníkům" hint={list ? `Jen těm, kdo souhlasili s novinkami. Tento měsíc zbývá ${list.left.toLocaleString('cs-CZ')} zpráv.` : undefined} action={<Btn tone="main" disabled={!program.running} onClick={() => setOpen(true)}>Napsat zprávu</Btn>}>
        {!program.running ? <Empty>Zprávy půjdou posílat, až program spustíte.</Empty> : !list ? task.note ?? <Empty>Načítám…</Empty> : !list.campaigns.length ? <Empty>Zatím jste nic neposlali.</Empty> : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">{list.campaigns.map((c) => (
            <li key={c.id} className="py-3 flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="font-medium">{c.subject}</p><p className={mutedClass}>{STATUS[c.status]}{c.status === 'scheduled' ? ` na ${when(c.sendOn)}` : ` ${when(c.finishedAt ?? c.createdAt, true)}`}, e-mailem {c.sentEmail}, upozorněním {c.sentPush}{c.failed ? `, nepovedlo se ${c.failed}` : ''}</p></div>{c.status === 'scheduled' || c.status === 'sending' ? <Btn tone="danger" busy={task.busy === c.id} onClick={() => task.run(c.id, async () => { await act('campaign.cancel', { id: c.id }); await load(); })}>Zastavit</Btn> : null}</li>
          ))}</ul>
        )}
      </Section>
      <Section title="Automatické zprávy">
        <Toggle label="Připomenout se, když zákazník přestane chodit" hint="Jednou, jen se souhlasem s novinkami." checked={draft.reactivation.enabled} onChange={(enabled) => change((d) => ({ ...d, reactivation: { ...d.reactivation, enabled } }))}>
          <div className="space-y-4"><Num inline label="Po kolika dnech" min={14} max={720} value={draft.reactivation.days} onChange={(v) => change((d) => ({ ...d, reactivation: { ...d.reactivation, days: v || 60 } }))} unit="dní bez nákupu" /><textarea aria-label="Text zprávy" rows={2} maxLength={500} placeholder="Dlouho jsme se neviděli. Vaše body na vás pořád čekají." value={draft.reactivation.message} onChange={(e) => change((d) => ({ ...d, reactivation: { ...d.reactivation, message: e.target.value } }))} className={inputClass} /></div>
        </Toggle>
        {draft.expiryMonths > 0 ? <div className="py-3 border-t border-gray-200 dark:border-gray-700 flex flex-wrap items-center gap-2 text-sm"><span>Upozornit na propadnutí</span><Num inline label="Dní předem" min={1} max={90} value={draft.expiryNoticeDays} onChange={(v) => change((d) => ({ ...d, expiryNoticeDays: v || 30 }))} unit="dní předem" /></div> : null}
        <p className={`${mutedClass} pt-3`}>Uvítání, odemčená odměna a změna podmínek se posílají samy. Jsou to provozní zprávy, souhlas s novinkami nepotřebují.</p>
      </Section>
      {open ? <Compose onClose={() => { setOpen(false); void load(); }} /> : null}
    </div>
  );
}
