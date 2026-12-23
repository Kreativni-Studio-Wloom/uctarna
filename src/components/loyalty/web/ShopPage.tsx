import Link from 'next/link';
import type { CSSProperties } from 'react';
import type { PublicProgram } from '@/lib/loyalty/present';
import { CardView, type CardFaceData } from './CardView';
import { DICT, amount, day, unit } from './i18n';
import { asset } from './theme';
import { Tilt } from './Tilt';
import { animOf } from './theme';

interface Props {
  p: PublicProgram;
  base: string;
  lang: 'cs' | 'en';
  hasCard?: boolean;
  /** Stránka konkrétní prodejny */
  store?: { slug: string; name: string; address: string; hours: string } | null;
}

/** Vzorová karta na úvodní stránce: rozběhnutá, ať je vidět, jak to vypadá v provozu. */
export function sampleFace(p: PublicProgram, lang: 'cs' | 'en'): CardFaceData {
  const balance = p.mode === 'stamps' ? Math.max(1, Math.round(p.stampsGoal * 0.6)) : p.rewards[0] ? Math.round(p.rewards[0].cost * 0.7) : 70;
  const next = p.rewards.find((r) => r.cost > balance);
  return { name: DICT[lang].namePh, balance, unitLabel: unit(balance, p.mode, lang), tierId: null, tierName: null, next: next ? DICT[lang].toReward(amount(next.cost - balance, p.mode, lang), next.name) : null };
}

/** „5. kus: sleva 50 %“ → štítek „5. kus“ a nadpis „Sleva 50 %“. Vlastní název obchodu zůstává nadpisem. */
function ruleParts(r: PublicProgram['rules'][number]) {
  const m = /^(\d+\. [^\s:]+|(?:Item|Purchase) no\. \d+):? (.+)$/.exec(r.text);
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return { chip: m ? m[1] : r.at > 1 ? `${r.at}×` : '', title: m && r.name === r.text ? cap(m[2]) : cap(r.name), note: r.text === r.name ? '' : m ? cap(m[2]) : r.text };
}

const when = (r: PublicProgram['rules'][number], lang: 'cs' | 'en') => {
  const t = DICT[lang];
  const out: string[] = [];
  if (r.days.length && r.days.length < 7) out.push([...r.days].sort().map((d) => t.days[d - 1]).join(', '));
  if (r.hours) out.push(`${r.hours.from}–${r.hours.to}`);
  if (r.validTo) out.push(t.validTo(day(r.validTo, lang)));
  return out.join(', ');
};

export function Coupons({ p, lang, ready = [] }: { p: PublicProgram; lang: 'cs' | 'en'; ready?: string[] }) {
  const t = DICT[lang];
  return (
    <>
      {p.rules.length ? (
        <div className="kupony">
          {p.rules.map((r) => { const x = ruleParts(r); return (
            <article key={r.id} className="kupon">
              {x.chip ? <span className="chip num">{x.chip}</span> : null}
              <h3>{x.title}</h3>{x.note ? <p className="sm">{x.note}</p> : null}{when(r, lang) ? <p className="sm">{when(r, lang)}</p> : null}
            </article>
          ); })}
        </div>
      ) : null}
      {p.rewards.length ? (
        <div className="kupony">
          {p.rewards.map((r) => (
            <article key={r.id} className={`kupon${ready.includes(r.id) ? ' ready' : ''}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {r.image ? <img src={asset(r.image, true)} alt="" loading="lazy" /> : null}
              <span className="chip num">{amount(r.cost, p.mode, lang)}</span>
              <h3>{r.name}</h3>
              {ready.includes(r.id) ? <p className="sm">{t.ready}</p> : r.description || r.text.toLowerCase() !== r.name.toLowerCase() ? <p className="sm">{r.description || r.text}</p> : null}
            </article>
          ))}
        </div>
      ) : null}
      {!p.rules.length && !p.rewards.length ? <p className="mut">{t.noRewards}</p> : null}
    </>
  );
}

export function Bonuses({ p, lang }: { p: PublicProgram; lang: 'cs' | 'en' }) {
  const t = DICT[lang];
  const v = (n: number) => amount(n, p.mode, lang);
  const items = [p.welcome ? t.welcomeBonus(v(p.welcome.amount)) : '', p.birthday ? t.birthdayBonus(v(p.birthday)) : '', p.referral ? t.referralBonus(v(p.referral)) : ''].filter(Boolean);
  return items.length ? <ul className="list">{items.map((x) => <li key={x}>{x}</li>)}</ul> : null;
}
export function Levels({ p, lang, current }: { p: PublicProgram; lang: 'cs' | 'en'; current?: string | null }) {
  const t = DICT[lang];
  if (!p.tiers.length) return null;
  return (
    <div className="stack">
      <h3>{t.levels}</h3>
      <ul className="list">
        {p.tiers.map((x) => (
          <li key={x.id} className="row" aria-current={x.id === current || undefined}>
            <span className="swatch" style={{ background: x.cardImage ? `center/cover url(${asset(x.cardImage, true)})` : x.cardColor2 && x.cardColor ? `linear-gradient(135deg,${x.cardColor},${x.cardColor2})` : x.cardColor ?? p.design.card.bg.color } as CSSProperties} />
            <span style={{ flex: 1 }}>{x.id === current ? <b>{x.name}</b> : x.name}</span>
            <span className="mut num">{t.levelFrom(amount(x.threshold, p.mode, lang))}{x.multiplier > 1 ? `, ${t.multiplier(x.multiplier.toLocaleString(t.locale))}` : ''}{x.discount > 0 ? `, ${t.always(x.discount.toLocaleString(t.locale))}` : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const host = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

/** Úvodní stránka obchodu. Bez háčků, aby ji uměl vykreslit server i živý náhled v editoru. */
export function ShopPage({ p, base, lang, hasCard, store }: Props) {
  const t = DICT[lang];
  const root = `${base}/${p.slug}`;
  const c = p.design.contact;
  const register = `${root}/registrace${store ? `?prodejna=${store.slug}` : ''}`;
  const socials = [['Instagram', c.instagram], ['Facebook', c.facebook], ['TikTok', c.tiktok]].filter(([, u]) => u);
  const sections: Record<string, JSX.Element | null> = {
    hero: (
      <section className="hero" key="hero"><div className="wrap">
        <div className="hero-txt in">
          <h1>{p.texts.headline}</h1>
          <p style={{ whiteSpace: 'pre-line' }}>{p.texts.welcome}</p>
          {store ? <p><b>{store.name}</b>{store.address ? <><br />{store.address}</> : null}</p> : null}
          {!p.running ? <p role="status"><b>{t.programOff}.</b> {t.programOffText}</p> : p.endsAt ? <p role="status"><b>{t.programEnding(day(p.endsAt, lang))}</b></p> : null}
        </div>
        <div className="stage">
          <div className="stage-card"><Tilt intensity={animOf(p.design)}><CardView p={p} face={sampleFace(p, lang)} /></Tilt></div>
        </div>
        <div className="hero-cta in">
            {hasCard ? <Link className="btn" href={`${root}/karta`}>{t.myCard}</Link>
              : p.accepts ? <><Link className="btn" href={register}>{p.texts.cta}</Link><Link className="lnk" href={`${base}/prihlaseni?next=/${p.slug}/karta`}><span className="mut">{t.haveCard}</span> {t.signIn}</Link></>
                : <Link className="btn" href={`${base}/prihlaseni?next=/${p.slug}/karta`}>{t.signIn}</Link>}
        </div>
      </div></section>
    ),
    how: (
      <section className="sec" key="how"><div className="wrap">
        <h2>{t.how}</h2>
        <div className="stack">
          {p.texts.how ? <p style={{ whiteSpace: 'pre-line', maxWidth: '62ch' }}>{p.texts.how}</p> : (
            <ol className="steps">
              <li><div><b>{t.howSteps[0]}</b>{t.howCard}</div></li>
              <li><div><b>{t.howSteps[1]}</b>{p.texts.earn}</div></li>
              <li><div><b>{t.howSteps[2]}</b>{t.howReward}</div></li>
            </ol>
          )}
          <Bonuses p={p} lang={lang} />
        </div>
      </div></section>
    ),
    rewards: (
      <section className="sec" key="rewards"><div className="wrap"><h2>{t.rewards}</h2><div className="stack"><Coupons p={p} lang={lang} /><Levels p={p} lang={lang} /></div></div></section>
    ),
    contact: c.address || c.phone || c.email || c.hours || c.web || socials.length || p.stores.length ? (
      <section className="sec" key="contact"><div className="wrap"><h2>{t.contact}</h2>
        <div className="stack">
          <dl className="facts">
            {c.address ? <div><dt>{p.name}</dt><dd><a href={`https://mapy.cz/zakladni?q=${encodeURIComponent(c.address)}`} rel="noreferrer" target="_blank">{c.address}</a></dd></div> : null}
            {c.hours ? <div><dt>{t.hours}</dt><dd>{c.hours}</dd></div> : null}
            {c.phone ? <div><dt>{t.phone}</dt><dd><a href={`tel:${c.phone.replace(/\s/g, '')}`}>{c.phone}</a></dd></div> : null}
            {c.email ? <div><dt>{t.email}</dt><dd><a href={`mailto:${c.email}`}>{c.email}</a></dd></div> : null}
            {c.web ? <div><dt>{t.web}</dt><dd><a href={c.web} rel="noreferrer" target="_blank">{host(c.web)}</a></dd></div> : null}
            {socials.length ? <div><dt>{t.locale === 'cs-CZ' ? 'Sítě' : 'Social'}</dt><dd className="row" style={{ flexWrap: 'wrap' }}>{socials.map(([n, u]) => <a key={n} href={u} rel="noreferrer" target="_blank">{n}</a>)}</dd></div> : null}
          </dl>
          {p.stores.length > 1 || (p.stores.length === 1 && !store) ? <><h3>{t.stores}</h3><ul className="list">{p.stores.map((s) => <li key={s.slug}><Link href={`${root}/${s.slug}`}><b>{s.name}</b></Link>{s.address ? <div className="mut">{s.address}</div> : null}{s.hours ? <div className="mut" style={{ whiteSpace: 'pre-line' }}>{s.hours}</div> : null}</li>)}</ul></> : null}
        </div>
      </div></section>
    ) : null,
    faq: p.design.faq.length ? (
      <section className="sec" key="faq"><div className="wrap"><h2>{t.faq}</h2><div className="faq">{p.design.faq.map((f, i) => <details key={i}><summary>{f.q}</summary><p>{f.a}</p></details>)}</div></div></section>
    ) : null,
  };
  return (
    <main>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {p.design.cover ? <img className="cover" src={asset(p.design.cover)} alt="" fetchPriority="high" /> : null}
      {p.design.blocks.filter((b) => b.visible).map((b) => sections[b.id])}
    </main>
  );
}
