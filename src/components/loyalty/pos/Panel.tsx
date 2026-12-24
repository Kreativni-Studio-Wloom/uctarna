'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Gift, RotateCcw, WifiOff, X } from 'lucide-react';
import type { ProgramConfig } from '@/lib/loyalty/config';
import { activeRewards, describeEffect, describeSlot, hasSlots, nextSlot, ruleProgress, slotsOf, stampRule } from '@/lib/loyalty/engine';
import { formatBalance } from '@/lib/loyalty/units';
import { LoyaltyApiError } from './api';
import { balanceText, configOf } from './logic';
import { fieldCls, PinField, primaryCls, quietCls } from './Pin';
import type { PosLoyalty } from './usePosLoyalty';

const box = 'rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800';

const smallCls = 'h-9 flex-shrink-0 rounded-lg border border-gray-300 px-3 text-xs font-semibold text-brand-700 hover:bg-gray-50 dark:border-gray-600 dark:text-brand-300 dark:hover:bg-gray-700';

/** Pás se zákazníkem nad košíkem. */
export function CustomerPanel({ l, addProduct }: { l: PosLoyalty; addProduct: (productId: string, name: string) => boolean }) {
  const [error, setError] = useState('');
  if (l.conflict) {
    const c = l.conflict;
    return (
      <div className={`${box} p-3`} role="alert">
        <p className="text-sm font-semibold text-gray-900 dark:text-white">{c.name}: karta je u jiného nákupu</p>
        <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-300">Právě ji má otevřenou {c.store}. Když ji převezmete, sleva se tam už neuplatní.</p>
        {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
        <div className="mt-2 flex gap-2">
          <button type="button" disabled={l.busy} onClick={() => { setError(''); l.attach(c.cardId, { force: true }).catch((e) => setError((e as Error).message)); }} className={`${primaryCls} flex-1`}>Převzít sem</button>
          <button type="button" onClick={l.dismissConflict} className={quietCls}>Nechat být</button>
        </div>
      </div>
    );
  }
  if (!l.customer) return null;
  if (!l.customer.card) {
    return (
      <div className={`${box} flex items-center gap-3 p-2.5`}>
        <WifiOff className="h-5 w-5 flex-shrink-0 text-gray-500" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">Karta {l.customer.offline.number ? `…${l.customer.offline.number.slice(-4)}` : 'zákazníka'}</p>
          <p className="text-xs text-gray-600 dark:text-gray-300">Bez internetu. {unitCaps(l)} se připíšou po připojení, slevu z karty teď dát nejde.</p>
        </div>
        <RemoveButton onClick={l.clear} />
      </div>
    );
  }
  return <Attached l={l} addProduct={addProduct} />;
}
const unitCaps = (l: PosLoyalty) => (l.customer?.card?.state.unit === 'stamps' ? 'Razítka' : 'Body');

function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Odebrat zákazníka z nákupu" title="Odebrat zákazníka" className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-800 dark:hover:bg-gray-700 dark:hover:text-white">
      <X className="h-4 w-4" />
    </button>
  );
}

function Attached({ l, addProduct }: { l: PosLoyalty; addProduct: (productId: string, name: string) => boolean }) {
  const [missing, setMissing] = useState('');
  const [open, setOpen] = useState(false);
  const [approve, setApprove] = useState<{ id: string; name: string } | null>(null);
  const card = l.customer!.card!;
  const c = configOf(card);
  const r = l.result;
  const unit = card.state.unit;
  const rewards = activeRewards(c);
  const left = card.state.balance - (r?.spent ?? 0);
  const rejected = (id: string) => (l.rewardIds.includes(id) ? r?.rejected.find((y) => y.rewardId === id)?.reason : undefined);
  // Uplatněná odměna je vidět jako sleva v košíku; tady zůstane, jen když ji uplatnit nešlo.
  const canUse = rewards.filter((x) => !l.rewardIds.includes(x.id) && x.cost <= left);
  const shown = [...rewards.filter((x) => rejected(x.id)), ...(open || canUse.length === 1 ? canUse : [])];
  const hint = nextHint(l, c);
  const add = (id: string, name: string) => setMissing(addProduct(id, name) ? '' : `„${name}“ v katalogu této prodejny není.`);

  return (
    <div className={`${box} overflow-hidden`} aria-live="polite">
      <div className="flex items-center gap-2 py-2 pl-3 pr-1.5 md:py-2.5 md:pl-4 md:pr-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-gray-900 dark:text-white md:text-base">
            {card.name}
            {card.tierName && <span className="font-normal text-gray-500 dark:text-gray-400"> · {card.tierName}</span>}
          </p>
          <p className="truncate text-xs tabular-nums text-gray-600 dark:text-gray-300 md:text-sm">
            {balanceText(card)}
            {r && r.earned !== 0 ? <span className="font-medium text-gray-900 dark:text-white"> · {r.earned > 0 ? '+' : '−'}{Math.abs(r.earned).toLocaleString('cs-CZ')} za tento nákup</span> : !r?.purchase && card.contact ? ` · ${card.contact}` : ''}
          </p>
        </div>
        <RemoveButton onClick={l.clear} />
      </div>

      {hasSlots(c) && <PunchRow l={l} c={c} />}
      {hint && <p className="px-3 pb-2.5 text-xs text-gray-600 dark:text-gray-300 md:px-4 md:pb-3">{hint}</p>}

      {!!r?.held.length && <UnverifiedBox key={card.cardId} l={l} />}

      {!!r?.offers.length && (
        <div className="space-y-2 border-t border-gray-200 px-3 py-2.5 dark:border-gray-700 md:px-4">
          {r.offers.map((o) => (
            <div key={o.ruleId} className="flex items-center gap-2">
              <Gift className="h-4 w-4 flex-shrink-0 text-green-600" />
              <p className="min-w-0 flex-1 text-xs text-gray-800 dark:text-gray-100">{o.name}: {o.productName} zdarma</p>
              <button type="button" onClick={() => add(o.productId, o.productName)} className={smallCls}>Přidat</button>
            </div>
          ))}
        </div>
      )}

      {canUse.length > 1 && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-11 w-full items-center justify-between border-t border-gray-200 px-3 text-left text-sm text-gray-900 hover:bg-gray-50 dark:border-gray-700 dark:text-white dark:hover:bg-gray-700/40 md:px-4">
          <span>Uplatnit odměnu <span className="text-gray-500 dark:text-gray-400">({canUse.length})</span></span>
          <ChevronDown className={`h-4 w-4 text-gray-500 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
        </button>
      )}
      {shown.length > 0 && (
        <ul className="divide-y divide-gray-200 border-t border-gray-200 dark:divide-gray-700 dark:border-gray-700">
          {shown.map((x) => {
            const no = rejected(x.id);
            const gift = no && x.effect.type === 'product' && x.effect.productId;
            return (
              <li key={x.id} className="flex items-center gap-2 px-3 py-2 md:px-4">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-gray-900 dark:text-white">{x.name}</p>
                  <p className={`text-xs ${no ? 'text-red-600 dark:text-red-400' : 'text-gray-600 dark:text-gray-300'}`}>{no ?? `${formatBalance(x.cost, unit)} · ${describeEffect(x.effect)}`}</p>
                </div>
                {gift && <button type="button" onClick={() => add(x.effect.productId!, x.effect.productName)} className={smallCls}>Přidat</button>}
                <button type="button" onClick={() => { if (!no && card.needsPin) setApprove({ id: x.id, name: x.name }); else l.toggleReward(x.id); setOpen(false); }} className={smallCls}>{no ? 'Zrušit' : 'Uplatnit'}</button>
              </li>
            );
          })}
        </ul>
      )}
      {approve && <RedeemDialog l={l} reward={approve} onClose={() => setApprove(null)} />}
      {missing && <p role="alert" className="px-3 pb-2.5 text-xs text-red-600 dark:text-red-400 md:px-4">{missing}</p>}

      {l.removed.some((x) => r?.hits.some((h) => h.ruleId === x.ruleId)) && (
        <div className="border-t border-gray-200 px-3 py-2 dark:border-gray-700 md:px-4">
          {l.removed.filter((x) => r?.hits.some((h) => h.ruleId === x.ruleId)).map((x) => (
            <p key={x.ruleId} className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
              <span className="min-w-0 flex-1 truncate"><s>{x.name}</s> · {x.reason}</span>
              <button type="button" onClick={() => l.restoreRule(x.ruleId)} className="flex h-9 items-center gap-1 rounded-lg px-2 font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-900/20"><RotateCcw className="h-3.5 w-3.5" />Vrátit</button>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Sleva pro nového zákazníka čeká, až potvrdí e-mail. Obsluha ji může na vlastní odpovědnost povolit. */
function UnverifiedBox({ l }: { l: PosLoyalty }) {
  const card = l.customer!.card!;
  const held = l.result!.held;
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    setNote('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const send = (to = '') => run(async () => { const sent = await l.verifySend(to); setNote(`Odesláno na ${sent}`); setEdit(false); setEmail(''); setCode(''); });
  const askEmail = !card.hasAccount && (edit || !card.emailHint);
  return (
    <div className="space-y-2.5 border-t border-amber-200 bg-amber-50 px-3 py-3 dark:border-amber-800 dark:bg-amber-900/20 md:px-4">
      <div>
        <p className="text-sm font-semibold text-gray-900 dark:text-white">Sleva čeká na potvrzení e-mailu</p>
        <p className="text-xs text-gray-700 dark:text-gray-200">
          {held.map((h) => `${h.name} (−${h.amount.toLocaleString('cs-CZ')} Kč)`).join(', ')}.{' '}
          {askEmail ? 'Zadejte e-mail zákazníka, pošleme mu kód.' : card.hasAccount ? (card.emailHint ? 'Zákazník potvrdí e-mail kódem na své kartě v telefonu.' : 'Zákazník na kartě nemá e-mail. Ať si ho doplní na své kartě v telefonu v sekci Účet a potvrdí kódem.') : `Zákazníkovi přišel kód na ${card.emailHint}. Ať ho nadiktuje, nebo si kartu otevře z e-mailu. Když ho nemá, pošlete nový.`}
        </p>
      </div>
      {askEmail ? (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (email.trim()) void send(email.trim()); }}>
          <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required maxLength={120} autoComplete="off" autoCapitalize="none" placeholder="E-mail zákazníka" aria-label="E-mail zákazníka" className={fieldCls} />
          <button type="submit" disabled={busy || !email.trim()} className={primaryCls}>Poslat</button>
        </form>
      ) : !card.hasAccount && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (code.length === 6) void run(() => l.verifyCode(code)); }}>
          <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="off" placeholder="Kód z e-mailu" aria-label="Kód z e-mailu" className={`${fieldCls} tabular-nums`} />
          <button type="submit" disabled={busy || code.length < 6} className={primaryCls}>Potvrdit</button>
        </form>
      )}
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {note && <p role="status" className="text-xs text-green-700 dark:text-green-300">{note}</p>}
      {card.emailHint && (
        <div className="flex flex-wrap gap-x-4">
          <button type="button" disabled={busy} onClick={() => void send()} className="min-h-[36px] text-xs font-medium text-brand-700 underline disabled:opacity-50 dark:text-brand-300">Poslat kód znovu</button>
          {!card.hasAccount && <button type="button" disabled={busy} onClick={() => { setEdit(!edit); setError(''); }} className="min-h-[36px] text-xs font-medium text-brand-700 underline disabled:opacity-50 dark:text-brand-300">{edit ? 'Zpět na kód' : 'Opravit e-mail'}</button>}
        </div>
      )}
      <button type="button" onClick={l.acceptUnverified} className={`${quietCls} w-full bg-white py-2 text-left dark:bg-gray-800`}>{card.emailHint ? 'Rozumím, že e-mail může být falešný, pokračovat i se slevou' : 'Rozumím, že zákazník není ověřený, pokračovat i se slevou'}</button>
    </div>
  );
}

/** Program s proměnlivým QR: samotné číslo karty odměnu neuplatní. */
function RedeemDialog({ l, reward, onClose }: { l: PosLoyalty; reward: { id: string; name: string }; onClose: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError('');
    try { await l.allowReward(reward.id, pin); onClose(); } catch (e) { setError((e as LoyaltyApiError).message); setPin(''); setBusy(false); }
  };
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Uplatnit odměnu" onClick={onClose}>
      <form onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (pin.length === 4) void save(); }} className="w-full max-w-sm space-y-3 rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] dark:bg-gray-800 sm:rounded-2xl">
        <div>
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{reward.name}</h3>
          <p className="text-sm text-gray-600 dark:text-gray-300">Odměnu potvrdí aktuální QR. Ať zákazník otevře kartu v telefonu a naskenujte ji, nebo zadejte PIN vedoucího.</p>
        </div>
        <PinField value={pin} onChange={setPin} />
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={`${quietCls} flex-1`}>Zpět</button>
          <button type="submit" disabled={busy || pin.length < 4} className={`${primaryCls} flex-1`}>Uplatnit</button>
        </div>
      </form>
    </div>,
    document.body
  );
}

/** Co říct zákazníkovi: sleva teď, nebo kolik zbývá do příští. */
function nextHint(l: PosLoyalty, c: ProgramConfig): string {
  const card = l.customer!.card!;
  if (hasSlots(c)) {
    // Sleva z tohoto nákupu je v košíku vidět sama, tady je až ta po něm.
    const n = nextSlot(stampRule(c)!, afterPurchase(l));
    return n ? `Další výhoda: ${describeSlot(n.slot, c.stamps.per === 'item')}, zbývá ${formatBalance(n.remaining, 'stamps')}.` : '';
  }
  if (l.result?.hits.length || l.result?.held.length) return '';
  // Jeden řádek: sleva příštího nákupu, jinak nejbližší odměna, jinak nejbližší sleva.
  const p = ruleProgress(c, card.state, new Date()).sort((a, b) => a.remaining - b.remaining)[0];
  const next = activeRewards(c).filter((x) => x.cost > card.state.balance).sort((a, b) => a.cost - b.cost)[0];
  if (next && p?.remaining !== 1) {
    const missing = next.cost - afterPurchase(l);
    return missing > 0 ? `Do odměny „${next.name}“ bude zbývat ${formatBalance(missing, card.state.unit)}.` : `Po zaplacení dosáhne na odměnu „${next.name}“.`;
  }
  if (!p) return '';
  return p.remaining === 1 ? `Příští ${p.items ? 'kus' : 'nákup'}: ${p.name}.` : `${p.name}: ještě ${p.remaining} ${p.items ? (p.remaining < 5 ? 'kusy' : 'kusů') : p.remaining < 5 ? 'nákupy' : 'nákupů'}.`;
}

const afterPurchase = (l: PosLoyalty) => Math.max(0, l.customer!.card!.state.balance) + Math.max(0, l.result?.earned ?? 0);

/** Kartička jako tenký ukazatel: plné dílky má, světlejší přibudou tímto nákupem, tečka značí slevu. */
function PunchRow({ l, c }: { l: PosLoyalty; c: ProgramConfig }) {
  const rule = stampRule(c)!;
  const goal = rule.everyN;
  const has = Math.max(0, l.customer!.card!.state.balance);
  const after = afterPurchase(l);
  const gifts = new Set(slotsOf(rule).map((s) => s.at));
  return (
    <div className={`flex px-3 pb-2 pt-0.5 md:px-4 ${goal > 15 ? 'gap-px' : 'gap-1'}`} role="img" aria-label={`${Math.min(has, goal)} z ${goal} razítek, po zaplacení ${after}`}>
      {Array.from({ length: goal }, (_, i) => {
        const at = i + 1;
        return (
          <span key={at} className="flex min-w-0 flex-1 flex-col items-center gap-1">
            <span className={`h-1.5 w-full rounded-full ${at <= has ? 'bg-brand-600' : at <= after ? 'bg-brand-300 dark:bg-brand-400' : 'bg-gray-200 dark:bg-gray-700'}`} />
            <span className={`h-1 w-1 rounded-full ${gifts.has(at) ? 'bg-green-600' : 'bg-transparent'}`} />
          </span>
        );
      })}
    </div>
  );
}

const REASONS = ['Zákazník ji teď nechce', 'Jiná akce', 'Omyl v nákupu'];

/** Řádky věrnostních slev v košíku. Odměna se jen vrátí, automatická sleva chce důvod (a PIN, když ho prodejna má). */
export function DiscountRows({ l }: { l: PosLoyalty }) {
  const [cut, setCut] = useState<{ id: string; name: string } | null>(null);
  const rows = l.result?.discounts ?? [];
  return (
    <>
      {rows.map((d) => (
        <div key={`${d.kind}-${d.refId}`} className="flex items-center justify-between rounded-lg border border-green-200 bg-green-50 p-2 dark:border-green-700 dark:bg-green-900/20 md:p-3">
          <div className="flex min-w-0 flex-1 items-center">
            <Gift className="mr-2 h-3.5 w-3.5 flex-shrink-0 text-green-600 md:h-4 md:w-4" />
            <span className="text-xs font-medium text-green-700 dark:text-green-300 md:text-sm">{d.name}</span>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2 pl-2">
            <span className="text-xs font-semibold text-green-700 dark:text-green-400 md:text-sm">-{d.amount.toFixed(2)} Kč</span>
            <button type="button" onClick={() => (d.kind === 'reward' ? l.toggleReward(d.refId) : setCut({ id: d.refId, name: d.name }))} aria-label={`Odebrat slevu ${d.name}`} title="Odebrat slevu" className="-m-1.5 flex h-9 w-9 items-center justify-center">
              <span className="flex h-6 w-6 items-center justify-center rounded bg-red-100 text-red-600 dark:bg-red-900/20 dark:text-red-400"><X className="h-3 w-3" /></span>
            </button>
          </div>
        </div>
      ))}
      {cut && <RemoveDialog l={l} rule={cut} onClose={() => setCut(null)} />}
    </>
  );
}

function RemoveDialog({ l, rule, onClose }: { l: PosLoyalty; rule: { id: string; name: string }; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [askPin, setAskPin] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await l.call('pin', pin ? { pin } : {});
    } catch (e) {
      const code = (e as LoyaltyApiError).code;
      if (code === 'pin_required') { setAskPin(true); setBusy(false); return; }
      // Bez internetu PIN ověřit nejde; odebrání se stejně zapíše do záznamu změn.
      if (code !== 'offline') { setError((e as Error).message); setPin(''); setBusy(false); return; }
    }
    l.removeRule({ ruleId: rule.id, name: rule.name, reason: reason.trim() });
    onClose();
  };
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Odebrat slevu" onClick={onClose}>
      <form onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 3) void save(); }} className="w-full max-w-sm space-y-3 rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] dark:bg-gray-800 sm:rounded-2xl">
        <div>
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Odebrat slevu?</h3>
          <p className="text-sm text-gray-600 dark:text-gray-300">{rule.name}. Nákup se do pořadí započítá i bez ní.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {REASONS.map((x) => <button key={x} type="button" onClick={() => setReason(x)} aria-pressed={reason === x} className={`min-h-[40px] rounded-lg border px-3 text-sm ${reason === x ? 'border-brand-600 bg-brand-50 font-medium text-brand-800 dark:bg-brand-900/30 dark:text-brand-200' : 'border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-200'}`}>{x}</button>)}
        </div>
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Nebo napište důvod" aria-label="Důvod" className={fieldCls} />
        {askPin && <PinField value={pin} onChange={setPin} />}
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={`${quietCls} flex-1`}>Nechat slevu</button>
          <button type="submit" disabled={busy || reason.trim().length < 3 || (askPin && pin.length < 4)} className={`${primaryCls} flex-1`}>Odebrat</button>
        </div>
      </form>
    </div>,
    document.body
  );
}
