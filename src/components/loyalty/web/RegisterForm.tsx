'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { PublicProgram } from '@/lib/loyalty/present';
import { useAction, useWeb } from './ctx';
import { amount } from './i18n';

interface Props { p: PublicProgram; me: { name: string } | null; store?: string; referral?: string; claim?: string; claimName?: string; claimEmail?: string }

export function RegisterForm({ p, me, store, referral, claim, claimName, claimEmail }: Props) {
  const { t, lang, href } = useWeb();
  const router = useRouter();
  const { busy, error, run, api } = useAction();
  const [name, setName] = useState(claimName ?? '');
  const [email, setEmail] = useState(claimEmail ?? '');
  const [phone, setPhone] = useState('');
  const [byPhone, setByPhone] = useState(false);
  const [birthday, setBirthday] = useState('');
  const [terms, setTerms] = useState(false);
  const [age, setAge] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [hp, setHp] = useState('');
  const submit = () => run(async () => {
    const r = await api<{ otpId: string | null }>('register', { slug: p.slug, name, email: byPhone ? '' : email, phone: byPhone ? phone : '', birthday: birthday || null, terms, age, marketing, lang, store, referral, claim, hp });
    // Kód z e-mailu dokončí na kartě; do té doby karta normálně funguje.
    if (r.otpId) sessionStorage.setItem('uct-otp', JSON.stringify({ id: r.otpId, email }));
    router.replace(href(`/${p.slug}/karta?nova=1`));
    router.refresh();
  });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {me?.name ? <p>{t.joinLead(me.name)}</p> : (
        <>
          <label className="field"><span>{t.name}</span><input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>
          {me ? null : byPhone ? (
            <div>
              <label className="field"><span>{t.phone}</span><input required type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /><small>{t.phoneHint}</small></label>
              <button type="button" className="lnk sm" onClick={() => setByPhone(false)}>{t.useEmail}</button>
            </div>
          ) : (
            <div>
              <label className="field"><span>{t.email}</span><input required type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} /><small>{t.emailHint}</small></label>
              <button type="button" className="lnk sm" onClick={() => setByPhone(true)}>{t.usePhone}</button>
            </div>
          )}
          {p.birthday ? <label className="field"><span>{t.birthday}</span><input type="date" autoComplete="bday" value={birthday} onChange={(e) => setBirthday(e.target.value)} /><small>{t.birthdayHint(amount(p.birthday, p.mode, lang))}</small></label> : null}
        </>
      )}
      <div className="hp" aria-hidden="true"><label>Web<input tabIndex={-1} autoComplete="off" value={hp} onChange={(e) => setHp(e.target.value)} /></label></div>
      <div>
        <label className="check"><input type="checkbox" required checked={terms} onChange={(e) => setTerms(e.target.checked)} /><span>{t.agreeA} <Link href={href(`/${p.slug}/podminky`)} target="_blank">{t.agreeTerms}</Link> {t.agreeB} <Link href={href(`/${p.slug}/ochrana-udaju`)} target="_blank">{t.agreePrivacy}</Link>.</span></label>
        <label className="check"><input type="checkbox" required checked={age} onChange={(e) => setAge(e.target.checked)} /><span>{t.age}</span></label>
        <label className="check"><input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} /><span>{t.marketing} <span className="mut">({t.optional})</span></span></label>
      </div>
      {error ? <p className="err" role="alert">{error}</p> : null}
      <button className="btn wide" disabled={busy}>{me ? t.addCard : t.createCard}</button>
    </form>
  );
}
