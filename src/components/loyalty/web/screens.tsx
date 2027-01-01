'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Account } from '@/lib/loyalty/server/account';
import type { PublicProgram } from '@/lib/loyalty/present';
import type { CustomerTx } from '@/lib/loyalty/server/view';
import { CardView } from './CardView';
import { faceOf } from './CardScreen';
import { passkeysHere, setLangCookie, Sheet, useAction, useWeb } from './ctx';
import { amount, day, money } from './i18n';
import { CodeForm, Login, PasskeyOffer } from './Login';
import { forgetOffline, savePageOffline } from './sw';
import { asset } from './theme';

/** Přihlášení na místě, kde ho je potřeba (i uvnitř aplikace na ploše iPhonu, která má vlastní přihlášení). */
export function LoginGate({ next, slug, accepts }: { next: string; slug?: string; accepts?: boolean }) {
  const { t, href } = useWeb();
  const router = useRouter();
  return (
    <main className="cardpage"><div className="wrap narrow stack in">
      <h1>{t.login}</h1>
      <p>{t.loginLead}</p>
      <Login next={next} onDone={() => { router.replace(href(next)); router.refresh(); }} />
      {slug && accepts ? <p>{t.noCard} <Link href={href(`/${slug}/registrace`)}><b>{t.createCard}</b></Link></p> : null}
    </div></main>
  );
}

/** Odkaz z e-mailu: přihlásí až po klepnutí, takže ho neutratí kontrola odkazů v poště. */
export function ConfirmLink({ id, token, next }: { id: string; token: string; next: string }) {
  const { t, href } = useWeb();
  const router = useRouter();
  const { busy, error, run, api } = useAction();
  return (
    <main className="cardpage"><div className="wrap narrow stack in">
      <h1>{error ? t.badLink : t.confirmTitle}</h1>
      {error ? <><p className="err" role="alert">{error}</p><Link className="btn" href={href(`/prihlaseni?next=${encodeURIComponent(next)}`)}>{t.signIn}</Link></> : (
        <><p>{t.confirmText}</p><button type="button" className="btn wide" disabled={busy} onClick={() => run(async () => { await api('verify', { id, link: token }); sessionStorage.removeItem('uct-otp'); router.replace(href(next)); router.refresh(); })}>{t.confirm}</button></>
      )}
    </div></main>
  );
}

export function ShopSearch() {
  const { t, lang, href } = useWeb();
  const { api } = useAction();
  const [q, setQ] = useState('');
  const [list, setList] = useState<{ slug: string; name: string; address: string; logo: string | null }[] | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (q.trim().length < 2) return setList(null);
    const n = ++seq.current;
    const i = setTimeout(() => { api<{ shops: NonNullable<typeof list> }>('search', { q }).then((r) => n === seq.current && setList(r.shops)).catch(() => undefined); }, 250);
    return () => clearTimeout(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, lang]);
  return (
    <div className="stack">
      <label className="field"><input type="search" aria-label={t.findShop} placeholder={t.findShopPh} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" /></label>
      <div aria-live="polite">{list ? list.length ? <ul className="list">{list.map((s) => <li key={s.slug}><Link href={href(`/${s.slug}`)} className="row" style={{ minHeight: 44, textDecoration: 'none' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {s.logo ? <img src={asset(s.logo, true)} alt="" style={{ width: 44, height: 44, objectFit: 'contain' }} /> : null}<span><b>{s.name}</b>{s.address ? <span className="mut sm" style={{ display: 'block' }}>{s.address}</span> : null}</span></Link></li>)}</ul> : <p className="mut">{t.nothingFound}</p> : null}</div>
    </div>
  );
}

export function MyCards({ me }: { me: Account }) {
  const { t, lang, href } = useWeb();
  useEffect(() => savePageOffline(), []);
  return (
    <main className="cardpage"><div className="wrap" style={{ display: 'grid', gap: 28 }}>
      <h1 className="in">{t.myCards}</h1>
      {me.cards.length ? (
        <ul className="wallet">{me.cards.map((c, i) => <li key={c.card.id} className="in" style={{ '--n': i + 1 } as React.CSSProperties}><Link href={href(`/${c.program.slug}/karta`)} aria-label={`${c.program.name}, ${amount(c.card.balance, c.card.unit, lang)}`} style={{ '--hf': `vk-${c.program.design.font},vk-hanken,sans-serif` } as React.CSSProperties}><CardView p={c.program} face={faceOf(c.card, lang, t)} /></Link></li>)}</ul>
      ) : <div className="stack"><h2>{t.cardsEmpty}</h2><p>{t.cardsEmptyText}</p></div>}
      <div className="narrow" style={{ width: '100%' }}><ShopSearch /></div>
    </div></main>
  );
}

export function History({ slug, first, next }: { slug: string; first: CustomerTx[]; next: string | null }) {
  const { t, lang } = useWeb();
  const { busy, error, run, api } = useAction();
  const [items, setItems] = useState(first);
  const [cursor, setCursor] = useState(next);
  useEffect(() => savePageOffline(), []);
  if (!items.length) return <p>{t.historyEmpty}</p>;
  return (
    <div className="stack">
      <div className="receipt num"><ol>
        {items.map((x) => (
          <li key={x.id} className={x.reversedAt ? 'void' : undefined}>
            <b>{t.tx[x.type] ?? x.type}{x.amount ? ` ${money(x.amount, lang)}` : ''}</b>
            <span className="plus">{x.delta > 0 ? '+' : x.delta < 0 ? '−' : ''}{x.delta ? amount(Math.abs(x.delta), x.unit, lang) : ''}</span>
            <span className="sm">{new Date(x.at).toLocaleString(t.locale, { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Prague' })}{x.store ? `, ${x.store}` : ''}{x.reversedAt ? `, ${t.cancelled}` : ''}</span>
            {x.receipt && <a className="sm" href={`/api/loyalty/receipt?slug=${encodeURIComponent(slug)}&tx=${encodeURIComponent(x.id)}`} target="_blank" rel="noopener noreferrer">{lang === 'cs' ? 'Zobrazit doklad' : 'View receipt'}</a>}
            {x.discounts.map((d, i) => <span key={i} className="sm">{d.name}: −{money(d.amount, lang)}</span>)}
            {x.note && x.note !== t.tx[x.type] ? <span className="sm">{x.note}</span> : null}
          </li>
        ))}
      </ol></div>
      {error ? <p className="err" role="alert">{error}</p> : null}
      {cursor ? <button type="button" className="btn line" disabled={busy} onClick={() => run(async () => { const r = await api<{ items: CustomerTx[]; next: string | null }>('history', { slug, before: cursor }); setItems([...items, ...r.items]); setCursor(r.next); })}>{t.more}</button> : null}
    </div>
  );
}

export function AccountScreen({ me: initial }: { me: Account }) {
  const { t, lang, href } = useWeb();
  const router = useRouter();
  const { busy, error, run, api } = useAction();
  const [me, setMe] = useState(initial);
  const [name, setName] = useState(me.name);
  const [birthday, setBirthday] = useState(me.birthday ?? '');
  const [ok, setOk] = useState('');
  const [sheet, setSheet] = useState<'' | 'email' | 'delete' | 'passkey'>('');
  const [newEmail, setNewEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [sure, setSure] = useState('');
  const [pk, setPk] = useState(false);
  useEffect(() => setPk(passkeysHere()), []);
  const gone = () => { forgetOffline(); sessionStorage.clear(); router.replace(href('') || '/'); router.refresh(); };
  const update = (r: { customer: Account }, msg = t.saved) => { setMe(r.customer); setOk(msg); };
  return (
    <main className="cardpage"><div className="wrap narrow" style={{ display: 'grid', gap: 36 }}>
      <h1>{t.account}</h1>
      <p aria-live="polite" className={ok ? '' : 'sr'}><b>{ok}</b></p>
      {error ? <p className="err" role="alert">{error}</p> : null}

      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => update(await api('profile', { name, birthday: birthday || null }))); }}>
        <h2>{t.profile}</h2>
        <label className="field"><span>{t.name}</span><input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        {me.phone ? <div className="note"><div><b>{t.phoneLabel}</b><div>{me.phone}</div></div><button type="button" className="lnk" disabled={busy} onClick={() => run(async () => update(await api('profile', { phone: '' })))}>{t.remove}</button></div> : null}
        <label className="field"><span>{t.birthday}</span><input type="date" autoComplete="bday" value={birthday} min={me.birthday ?? undefined} max={me.birthday ?? undefined} disabled={me.birthdayLocked && !me.birthday} onChange={(e) => setBirthday(e.target.value)} /><small>{me.birthdayLocked ? t.birthdayFixed : t.birthdayOnce}</small></label>
        <button className="btn" disabled={busy}>{t.save}</button>
        <div className="note"><div><b>{t.email}</b><div style={{ overflowWrap: 'anywhere' }}>{me.email || me.pendingEmail || '–'}{me.email && me.emailVerified ? '' : me.pendingEmail ? <span className="mut"> ({t.unverified})</span> : ''}</div></div><button type="button" className="lnk" onClick={() => { setOtp(''); setSheet('email'); }}>{t.changeEmail}</button></div>
        <label className="field"><span>{t.language}</span><select value={lang} onChange={(e) => run(async () => { const l = e.target.value as 'cs' | 'en'; setLangCookie(l); await api('profile', { lang: l }); router.refresh(); })}><option value="cs">Čeština</option><option value="en">English</option></select></label>
      </form>

      <section className="stack"><h2>{t.devices}</h2>
        <p>{me.passkeys.length ? t.devicesText : t.noPasskeys}</p>
        {me.passkeys.length ? <ul className="list">{me.passkeys.map((k) => <li key={k.id} className="row between"><span>{k.name}<span className="mut sm" style={{ display: 'block' }}>{day(k.createdAt, lang)}</span></span><button type="button" className="lnk" disabled={busy} onClick={() => run(async () => update(await api('passkeyRemove', { id: k.id })))}>{t.remove}</button></li>)}</ul> : null}
        {pk ? <button type="button" className="btn line" onClick={() => setSheet('passkey')}>{t.passkeyAdd}</button> : null}
        <button type="button" className="lnk" disabled={busy} onClick={() => run(async () => { await api('signOutElsewhere'); setOk(t.signedOutElsewhere); })}>{t.signOutElsewhere}</button>
      </section>

      {me.cards.length ? (
        <section className="stack"><h2>{t.consents}</h2><p>{t.consentsText}</p>
          <ul className="list">{me.cards.map(({ card, program }) => (
            <li key={card.id}>
              <label className="check"><input type="checkbox" checked={card.marketing} disabled={busy} onChange={(e) => { const granted = e.target.checked; run(async () => update(await api('marketing', { slug: program.slug, granted }))); }} /><span><b>{program.name}</b></span></label>
              <button type="button" className="lnk sm danger" disabled={busy} onClick={() => { if (confirm(t.leaveConfirm(program.name))) run(async () => { await api('leave', { slug: program.slug }); forgetOffline(); setMe({ ...me, cards: me.cards.filter((c) => c.card.id !== card.id) }); }); }}>{t.leave}</button>
            </li>
          ))}</ul>
        </section>
      ) : null}

      <section className="stack"><h2>{t.data}</h2>
        <button type="button" className="btn line" disabled={busy} onClick={() => run(async () => { const d = await api('export'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' })); a.download = 'moje-data.json'; a.click(); })}>{t.exportData}</button>
        <div className="row between" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="lnk" disabled={busy} onClick={() => run(async () => { await api('logout'); gone(); })}>{t.signOut}</button>
          <button type="button" className="lnk danger" onClick={() => setSheet('delete')}>{t.deleteAccount}</button>
        </div>
      </section>
    </div>

      <Sheet open={sheet === 'email'} onClose={() => setSheet('')} title={t.changeEmail}>
        {otp ? <CodeForm otpId={otp} email={newEmail} onDone={(c) => { update({ customer: c }, t.verified); setSheet(''); }} /> : (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => setOtp((await api<{ otpId: string }>('changeEmail', { email: newEmail })).otpId)); }}>
            <label className="field"><span>{t.newEmail}</span><input type="email" required autoComplete="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} /></label>
            {error ? <p className="err" role="alert">{error}</p> : null}
            <button className="btn wide" disabled={busy}>{t.sendCode}</button>
          </form>
        )}
      </Sheet>
      <Sheet open={sheet === 'passkey'} onClose={() => setSheet('')} title={t.passkeyOffer}><PasskeyOffer onDone={(c) => { update({ customer: c }, t.passkeyDone); setSheet(''); }} /></Sheet>
      <Sheet open={sheet === 'delete'} onClose={() => setSheet('')} title={t.deleteAccount}>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('delete', { confirm: 'SMAZAT' }); gone(); }); }}>
          <p>{t.deleteText}</p>
          <label className="field"><span>{t.deleteType}</span><input value={sure} autoCapitalize="characters" autoComplete="off" onChange={(e) => setSure(e.target.value)} /></label>
          {error ? <p className="err" role="alert">{error}</p> : null}
          <button className="btn wide" style={{ background: '#B3180F' }} disabled={busy || sure.trim().toUpperCase() !== 'SMAZAT'}>{t.deleteAccount}</button>
        </form>
      </Sheet>
    </main>
  );
}

export function Unsubscribe({ p, c, s }: { p: string; c: string; s: string }) {
  const { t } = useWeb();
  const { busy, error, run, api } = useAction();
  const [done, setDone] = useState('');
  return (
    <main className="cardpage"><div className="wrap narrow stack">
      <h1>{t.unsubTitle}</h1>
      {done ? <p role="status">{t.unsubDone(done)}</p> : <><p>{t.unsubText}</p>{error ? <p className="err" role="alert">{error}</p> : null}<button type="button" className="btn wide" disabled={busy} onClick={() => run(async () => setDone((await api<{ shop: string }>('unsubscribe', { p, c, s })).shop || 'Obchod'))}>{t.unsubCta}</button></>}
    </div></main>
  );
}

export function Tabs({ p, current }: { p: PublicProgram; current: 'card' | 'rewards' | 'history' }) {
  const { t, href } = useWeb();
  const items = [['card', `/${p.slug}/karta`], ['rewards', `/${p.slug}/odmeny`], ['history', `/${p.slug}/historie`], ['account', '/ucet']] as const;
  return <div className="tabs"><nav aria-label={p.name}>{items.map(([k, u]) => <Link key={k} href={href(u)} aria-current={k === current ? 'page' : undefined}>{t.tabs[k]}</Link>)}</nav></div>;
}
