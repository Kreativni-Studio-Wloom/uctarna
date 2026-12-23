'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Account } from '@/lib/loyalty/server/account';
import type { PublicProgram } from '@/lib/loyalty/present';
import type { CustomerCard } from '@/lib/loyalty/server/view';
import { WALLET_ENABLED } from '@/lib/loyalty/units';
import { CardView, type CardFaceData } from './CardView';
import { CodePanel } from './CodePanel';
import { isIos, isStandalone, passkeysHere, Sheet, useAction, useWeb } from './ctx';
import { confetti } from './fx';
import { amount, day, unit } from './i18n';
import { CodeForm, PasskeyOffer } from './Login';
import { SaveImage } from './SaveImage';
import { savePageOffline } from './sw';
import { animOf } from './theme';
import { Tilt } from './Tilt';
import { useLiveCard } from './useLiveCard';

export function faceOf(card: CustomerCard, lang: 'cs' | 'en', t: { toReward: (v: string, r: string) => string }, balance = card.balance): CardFaceData {
  return { name: card.name, balance, unitLabel: unit(balance, card.unit, lang), tierId: card.tier?.id, tierName: card.tier?.name, next: card.next ? t.toReward(amount(card.next.remaining, card.unit, lang), card.next.name) : null };
}

const gift = (slots: { at: number; label: string }[], i: number) => slots.find((s) => s.at === i + 1)?.label;

/** Číslo plynule doběhne na novou hodnotu. */
function useCount(to: number, on: boolean) {
  const [v, setV] = useState(to);
  const from = useRef(to);
  useEffect(() => {
    const a = from.current;
    if (a === to) return;
    from.current = to;
    if (!on || matchMedia('(prefers-reduced-motion: reduce)').matches) return setV(to);
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => { const k = Math.min(1, (now - start) / 900); setV(Math.round(a + (to - a) * (1 - (1 - k) ** 3))); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); setV(to); };
  }, [to, on]);
  return v;
}

const I = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const ICON = { image: 'M12 4v11m0 0 4-4m-4 4-4-4M4 19h16', share: 'M8 12h8M14 6l6 6-6 6M4 5v14', friend: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M19 7v6m3-3h-6', home: 'M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zm5 6v6m3-3H9', bell: 'M6 9a6 6 0 1 1 12 0c0 6 2 7 2 7H4s2-1 2-7zm4 10a2 2 0 0 0 4 0' };

interface InstallEvent extends Event { prompt: () => Promise<void> }

export function CardScreen({ card: initial, program: p, me, isNew }: { card: CustomerCard; program: PublicProgram; me: Account; isNew: boolean }) {
  const { t, lang, href } = useWeb();
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const anim = animOf(p.design);
  const [toast, setToast] = useState('');
  const [gain, setGain] = useState(0);
  const [fresh, setFresh] = useState(0);
  const { card, offline } = useLiveCard(initial, (now, before) => {
    // Plná kartička se vymění za novou: razítka ubyla, ale zákazník sbíral.
    const swapped = p.slots.length > 0 && now.balance < before.balance && now.lifetime > before.lifetime;
    const diff = swapped ? now.lifetime - before.lifetime : now.balance - before.balance;
    if (diff) {
      setGain(diff); setFresh(diff > 0 ? Math.min(diff, now.balance) : 0);
      setTimeout(() => setGain(0), 2000);
      setToast((diff > 0 ? t.gained : t.lost)(amount(Math.abs(diff), now.unit, lang)));
    }
    const opened = now.available.find((id) => !before.available.includes(id));
    const tierUp = now.tier && now.tier.id !== before.tier?.id && now.lifetime > before.lifetime;
    if (swapped) setToast(t.newCard);
    if (opened) setToast(t.unlocked(p.rewards.find((r) => r.id === opened)?.name ?? ''));
    else if (tierUp) setToast(t.newTier(now.tier!.name));
    if (opened || tierUp || swapped) confetti(root.current, anim);
    savePageOffline();
  });
  const shown = useCount(card.balance, anim !== 'off');
  useEffect(() => { if (!toast) return; const i = setTimeout(() => setToast(''), 3600); return () => clearTimeout(i); }, [toast]);

  const [sheet, setSheet] = useState<'' | 'image' | 'install' | 'code' | 'passkey'>('');
  const [otp, setOtp] = useState<{ id: string; email: string } | null>(null);
  const [install, setInstall] = useState<InstallEvent | null>(null);
  const [env, setEnv] = useState({ ios: false, installed: true, push: '' as '' | 'ask' | 'on' | 'denied' | 'ios', passkey: false });
  const act = useAction();
  useEffect(() => {
    savePageOffline();
    const ios = isIos();
    const installed = isStandalone();
    const canPush = 'PushManager' in window && 'serviceWorker' in navigator && 'Notification' in window;
    setEnv({ ios, installed, passkey: passkeysHere(), push: canPush ? (Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'denied' : 'ask') : ios && !installed ? 'ios' : '' });
    try { const o = JSON.parse(sessionStorage.getItem('uct-otp') ?? 'null'); if (o?.id) setOtp(o); } catch { /* bez uloženého kódu */ }
    const e = (x: Event) => { x.preventDefault(); setInstall(x as InstallEvent); };
    addEventListener('beforeinstallprompt', e);
    return () => removeEventListener('beforeinstallprompt', e);
  }, []);
  useEffect(() => { if (isNew && me.emailVerified && !me.passkeys.length && passkeysHere()) setSheet('passkey'); }, [isNew, me.emailVerified, me.passkeys.length]);

  const verified = () => { sessionStorage.removeItem('uct-otp'); setOtp(null); setToast(t.verified); setSheet(!me.passkeys.length && passkeysHere() ? 'passkey' : ''); router.refresh(); };
  const openCode = () => act.run(async () => {
    let o = otp;
    if (!o) { const r = await act.api<{ otpId: string; email: string }>('resend'); o = { id: r.otpId, email: r.email }; setOtp(o); }
    setSheet('code');
  });
  const push = () => act.run(async () => {
    if ((await Notification.requestPermission()) !== 'granted') return setEnv((x) => ({ ...x, push: Notification.permission === 'denied' ? 'denied' : 'ask' }));
    const [{ key }, reg] = await Promise.all([act.api<{ key: string }>('pushKey'), navigator.serviceWorker.ready]);
    const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const s = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw })).toJSON();
    await act.api('push', { endpoint: s.endpoint, keys: s.keys });
    setEnv((x) => ({ ...x, push: 'on' }));
  });
  const shareLink = async (url: string, text?: string) => {
    if (navigator.share) { try { await navigator.share({ url, text }); } catch { /* zrušeno */ } return; }
    await navigator.clipboard.writeText(text ? `${text} ${url}` : url);
    setToast(t.linkCopied);
  };
  const abs = (path: string) => `${location.origin}${href(path)}`;
  const ready = p.rewards.filter((r) => card.available.includes(r.id));

  return (
    <main className="cardpage" ref={root}>
      <div className="wrap two">
        <div className="stick">
          {me.cards.length > 1 ? (
            <nav className="switch" aria-label={t.myCards}>
              {me.cards.map((c) => { const bg = c.program.tiers.find((x) => x.id === c.card.tier?.id)?.cardColor ?? c.program.design.card.bg.color; return <Link key={c.card.id} href={href(`/${c.program.slug}/karta`)} aria-current={c.program.slug === p.slug ? 'page' : undefined} style={{ '--mc': bg, '--mt': c.program.design.card.text } as React.CSSProperties}>{c.program.name}</Link>; })}
            </nav>
          ) : null}
          {offline ? <p className="sm" role="status" style={{ marginBottom: 12 }}><b>{t.offline}</b></p> : null}
          <div className="sleeve-in in">
            <Tilt intensity={anim}><CardView p={p} face={faceOf(card, lang, t, shown)} fresh={fresh}>{gain ? <span className="plus-pop" key={card.updatedAt} aria-hidden="true">{gain > 0 ? '+' : '−'}{Math.abs(gain)}</span> : null}</CardView></Tilt>
            {card.status === 'blocked' ? <div className="tear"><p><b>{t.blocked}</b></p></div> : <CodePanel number={card.number} qr={card.qr} dynamic={card.dynamicQr} slug={p.slug} live={!offline} />}
          </div>
          <p className="sr" role="status" aria-live="polite">{amount(card.balance, card.unit, lang)}</p>
        </div>

        <div className="stack in" style={{ '--n': 2 } as React.CSSProperties}>
          {!me.emailVerified && me.pendingEmail ? (
            <div className="panel stack"><h3>{t.verifyTitle}</h3><p>{t.verifyText(me.pendingEmail)}</p><button type="button" className="btn" disabled={act.busy} onClick={openCode}>{t.verifyNow}</button></div>
          ) : null}
          {act.error ? <p className="err" role="alert">{act.error}</p> : null}

          {ready.length ? (
            <section className="stack"><h2>{t.readyTitle}</h2>
              <div className="kupony" style={{ gridTemplateColumns: '1fr' }}>{ready.map((r) => <article key={r.id} className="kupon ready"><div className="kupon-l"><b className="num">{r.cost}</b>{unit(r.cost, p.mode, lang)}</div><div className="kupon-r"><h3>{r.name}</h3><p className="sm">{t.readyHint}</p></div></article>)}</div>
            </section>
          ) : null}
          {card.next ? (
            <section className="panel stack"><h3>{t.toReward(amount(card.next.remaining, card.unit, lang), card.next.name)}</h3>
              <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={card.next.cost} aria-valuenow={card.balance} aria-label={card.next.name}><i style={{ '--v': card.ratio } as React.CSSProperties} /></div>
              <p className="mut sm num">{card.balance.toLocaleString(t.locale)} / {amount(card.next.cost, card.unit, lang)}</p>
            </section>
          ) : null}
          {card.rules.length ? (
            <section className="panel" aria-label={t.auto}>
              {card.rules.map((r, i) => (
                <div key={r.id} style={i ? { marginTop: 22 } : undefined}>
                  <h3>{t.ruleLeft(Math.max(0, r.remaining - 1), r.items, r.name)}</h3>
                  {r.everyN <= 15 ? <div className="punch num" aria-hidden="true">{Array.from({ length: r.everyN }, (_, n) => <i key={n} className={`${n < r.done ? 'on' : ''}${gift(r.slots, n) ? ' last' : ''}`}>{gift(r.slots, n) ?? n + 1}</i>)}</div>
                    : <div className="bar" style={{ marginTop: 12 }}><i style={{ '--v': r.done / r.everyN } as React.CSSProperties} /></div>}
                </div>
              ))}
            </section>
          ) : null}

          {card.nextTier || card.expiring || card.welcomePending || card.termsOutdated || card.outdatedImage || card.legacyUntil ? (
            <div className="sm">
              {card.nextTier ? <div className="note"><span>{t.nextTier(amount(card.nextTier.remaining, card.unit, lang), card.nextTier.name)}</span></div> : null}
              {card.expiring ? <div className="note"><b>{t.expiring(amount(card.expiring.amount, card.unit, lang), day(card.expiring.on, lang))}</b></div> : null}
              {card.welcomePending ? <div className="note"><span>{t.welcomePending(amount(card.welcomePending.amount, card.unit, lang), card.welcomePending.when === 'first_purchase')}</span></div> : null}
              {card.legacyUntil ? <div className="note"><span>{t.legacy(day(card.legacyUntil, lang))}</span></div> : null}
              {card.termsOutdated ? <div className="note"><span>{t.termsChanged}</span><Link className="lnk" href={href(`/${p.slug}/podminky`)}>{t.read}</Link></div> : null}
              {card.outdatedImage ? <div className="note"><span>{t.outdated}</span><button type="button" className="lnk" onClick={() => setSheet('image')}>{t.download}</button></div> : null}
            </div>
          ) : null}

          <div className="acts">
            {/* Místo pro Apple a Google Wallet; zapne se příznakem WALLET_ENABLED. */}
            {WALLET_ENABLED ? <button type="button">{env.ios ? t.walletApple : t.walletGoogle}</button> : null}
            {card.status === 'active' ? <button type="button" onClick={() => setSheet('image')}><I d={ICON.image} /><span><b>{t.saveImage}</b><span>{t.saveImageLead}</span></span></button> : null}
            {!env.installed ? <button type="button" onClick={() => (install ? install.prompt().then(() => setInstall(null)) : setSheet('install'))}><I d={ICON.home} /><span><b>{t.install}</b><span>{t.installLead}</span></span></button> : null}
            {env.push === 'ask' ? <button type="button" disabled={act.busy} onClick={push}><I d={ICON.bell} /><span><b>{t.push}</b><span>{t.pushLead}</span></span></button> : env.push ? <div className="note"><span className="row"><I d={ICON.bell} /><span className="sm">{env.push === 'on' ? t.pushOn : env.push === 'denied' ? t.pushDenied : t.pushIos}</span></span></div> : null}
            {p.referral ? <button type="button" onClick={() => shareLink(abs(`/${p.slug}/registrace?doporuceni=${card.id}`), t.inviteText(p.name))}><I d={ICON.friend} /><span><b>{t.invite}</b><span>{t.referralBonus(amount(p.referral, p.mode, lang))}</span></span></button> : null}
            <button type="button" onClick={() => shareLink(abs(`/${p.slug}/karta`))}><I d={ICON.share} /><span><b>{t.shareCard}</b></span></button>
          </div>
          <p className="mut sm">{t.brighter}</p>
        </div>
      </div>

      {toast ? <div className="toast" role="status">{toast}</div> : null}
      <SaveImage card={card} open={sheet === 'image'} onClose={() => setSheet('')} />
      <Sheet open={sheet === 'code'} onClose={() => setSheet('')} title={t.verifyTitle}>{otp ? <CodeForm otpId={otp.id} email={otp.email} onDone={verified} /> : null}</Sheet>
      <Sheet open={sheet === 'passkey'} onClose={() => setSheet('')} title={t.passkeyOffer}><PasskeyOffer onDone={() => { setSheet(''); setToast(t.passkeyDone); router.refresh(); }} onLater={() => setSheet('')} /></Sheet>
      <Sheet open={sheet === 'install'} onClose={() => setSheet('')} title={t.install}><p>{t.installLead}</p><ol className="steps">{(env.ios ? t.installIos : t.installAndroid).map((x) => <li key={x}><div><b>{x}</b></div></li>)}</ol></Sheet>
    </main>
  );
}
