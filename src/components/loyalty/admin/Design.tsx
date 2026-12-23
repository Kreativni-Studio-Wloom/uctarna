'use client';

import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import '@/app/(karty)/pisma.css';
import { BLOCK_LABELS, FONT_LABELS, FONTS, type Background, type Design as D, type ProgramConfig } from '@/lib/loyalty/config';
import { checkDesign } from '@/lib/loyalty/colors';
import { PATTERN_LABELS, PATTERNS } from '@/lib/loyalty/pattern';
import { designFromLogo, infoFromPalette } from '@/lib/loyalty/logo';
import { applyTemplate, TEMPLATES } from '@/lib/loyalty/templates';
import type { AssetMeta } from '@/lib/loyalty/server/assets';
import { useAdmin } from './data';
import { Frame, MiniCard, ServerImage } from './Preview';
import { Btn, Color, Empty, Field, inputClass, mutedClass, Pick, Section, Seg, Text, Toggle } from './ui';
import { ImageField } from './Upload';

type Part = 'look' | 'card' | 'texts' | 'gallery' | 'wallet';
const PARTS: { id: Part; label: string }[] = [{ id: 'look', label: 'Barvy a logo' }, { id: 'card', label: 'Karta' }, { id: 'texts', label: 'Texty a stránka' }, { id: 'gallery', label: 'Obrázek do galerie' }, { id: 'wallet', label: 'Wallet (brzy)' }];

/** Změna podle cesty „colors.primary“ (kvůli opravě jedním klepnutím z kontroly vzhledu). */
const setPath = (d: D, path: string, v: unknown): D => { const [k, ...rest] = path.split('.'); const cur = d as unknown as Record<string, unknown>; return { ...d, [k]: rest.length ? setPath(cur[k] as D, rest.join('.'), v) : v } as D; };

export function useDesign() {
  const a = useAdmin();
  const set = (p: Partial<D>) => a.change((c) => ({ ...c, design: { ...c.design, ...p } }));
  return { ...a, d: a.draft.design, set };
}

export function Templates({ cols = 'grid-cols-2 sm:grid-cols-3' }: { cols?: string }) {
  const { d, draft, change } = useDesign();
  return (
    <div role="radiogroup" aria-label="Šablona vzhledu" className={`grid gap-3 ${cols}`}>
      {TEMPLATES.map((t) => (
        <button key={t.id} type="button" role="radio" aria-checked={d.template === t.id} title={t.hint} onClick={() => change((c) => ({ ...c, design: applyTemplate(c.design, t.id) }))} className={`p-1.5 rounded-lg border-2 ${d.template === t.id ? 'border-brand-600' : 'border-transparent hover:border-gray-300 dark:hover:border-gray-600'}`}>
          <MiniCard name={draft.name} bg={t.card} text={t.card.text} accent={t.card.accent} pattern={t.card.pattern} font={t.font} /><span className="block text-xs mt-1.5 text-gray-700 dark:text-gray-300">{t.name}</span>
        </button>
      ))}
    </div>
  );
}
/** Po nahrání loga se podle něj rovnou nastaví celý vzhled; jedním klepnutím jde vrátit předchozí. */
export function LogoField() {
  const { d, set, setLogo, logo, change } = useDesign();
  const [before, setBefore] = useState<D | null>(null);
  const palette = d.logoInfo?.colors.map((x) => x.c) ?? logo?.palette ?? [];
  const adapt = (a: Pick<AssetMeta, 'logo' | 'palette'>) => { setBefore(d); change((c) => ({ ...c, design: designFromLogo({ ...c.design, ...(a.logo ? { logoInfo: a.logo } : {}) }, a.logo ?? infoFromPalette(a.palette)) })); };
  const undo = () => { if (!before) return; const { font, template, colors, card, gallery, wallet } = before; change((c) => ({ ...c, design: { ...c.design, font, template, colors, card, gallery, wallet } })); setBefore(null); };
  return (
    <div>
      <ImageField label="Logo" hint="PNG, SVG nebo JPG. Barvy karty se mu přizpůsobí." kind="logo" value={d.logo} onRemove={() => { set({ logo: null, logoInfo: null }); setLogo(null); setBefore(null); }} onUploaded={(a) => { setLogo(a); adapt(a); }} />
      {d.logo && palette.length ? (
        <div className="flex flex-wrap items-center gap-3 py-1">
          <span className="flex -space-x-1.5" aria-hidden>{palette.slice(0, 5).map((c) => <span key={c} className="w-7 h-7 rounded-full border-2 border-white dark:border-gray-800 shadow-sm" style={{ background: c }} />)}</span>
          {before ? <><span className="text-sm text-gray-700 dark:text-gray-300" role="status">Vzhled je podle loga.</span><Btn tone="text" onClick={undo}>Vrátit předchozí</Btn></> : <Btn disabled={!logo && !d.logoInfo} onClick={() => adapt(logo ?? { logo: d.logoInfo ?? undefined, palette })}>Přizpůsobit vzhled logu</Btn>}
        </div>
      ) : null}
    </div>
  );
}

function BgFields({ value, onChange, kind }: { value: Background; onChange: (b: Background) => void; kind: 'card' | 'gallery' }) {
  return (
    <div className="space-y-4">
      <Seg label="Pozadí" value={value.type} onChange={(type) => onChange({ ...value, type })} options={[{ id: 'color', label: 'Barva' }, { id: 'gradient', label: 'Přechod' }, { id: 'image', label: 'Obrázek' }]} />
      {value.type === 'image' ? <ImageField label="Obrázek pozadí" kind={kind} value={value.image} onRemove={() => onChange({ ...value, image: null, type: 'color' })} /> : (
        <div className="grid sm:grid-cols-2 gap-4"><Color label="Barva" value={value.color} onChange={(color) => onChange({ ...value, color })} />{value.type === 'gradient' ? <Color label="Druhá barva" value={value.color2} onChange={(color2) => onChange({ ...value, color2 })} /> : null}</div>
      )}
      {value.type === 'gradient' ? <label className="block text-sm">Směr přechodu<input type="range" min={0} max={360} step={15} value={value.angle} onChange={(e) => onChange({ ...value, angle: Number(e.target.value) })} className="w-full accent-brand-600 h-11" /></label> : null}
    </div>
  );
}

function Look() {
  const { d, set } = useDesign();
  return (
    <>
      <Section title="Šablona"><Templates /></Section>
      <Section title="Logo a obrázky">
        <LogoField />
        <ImageField label="Ikona" hint="Čtverec na plochu telefonu a do QR kódu" kind="icon" value={d.icon} onRemove={() => set({ icon: null })} />
        <ImageField label="Úvodní fotka stránky" hint="Nepovinná, na šířku" kind="cover" value={d.cover} onRemove={() => set({ cover: null })} />
      </Section>
      <Section title="Barvy stránky">
        <div className="grid sm:grid-cols-2 gap-4">
          <Color label="Tlačítka" value={d.colors.primary} onChange={(primary) => set({ colors: { ...d.colors, primary } })} />
          <Color label="Pozadí" value={d.colors.background} onChange={(background) => set({ colors: { ...d.colors, background } })} />
          <Color label="Text" value={d.colors.text} onChange={(text) => set({ colors: { ...d.colors, text } })} />
          <Color label="Panely a kupony" value={d.colors.surface} onChange={(surface) => set({ colors: { ...d.colors, surface } })} />
        </div>
      </Section>
      <Section title="Písmo nadpisů">
        <div role="radiogroup" aria-label="Písmo nadpisů" className="grid sm:grid-cols-2 gap-2">
          {FONTS.map((f) => <button key={f} type="button" role="radio" aria-checked={d.font === f} onClick={() => set({ font: f })} className={`text-left px-3 py-2 rounded-lg border-2 ${d.font === f ? 'border-brand-600' : 'border-gray-200 dark:border-gray-700'}`}><span className="block text-xl font-bold leading-snug" style={{ fontFamily: `vk-${f}` }}>Příští káva</span><span className="text-xs text-gray-600 dark:text-gray-400">{FONT_LABELS[f]}</span></button>)}
        </div>
      </Section>
    </>
  );
}

function CardPart() {
  const { d, set } = useDesign();
  const c = d.card;
  const put = (p: Partial<D['card']>) => set({ card: { ...c, ...p } });
  return (
    <>
      <Section title="Pozadí a vzor">
        <BgFields kind="card" value={c.bg} onChange={(bg) => put({ bg })} />
        {c.bg.type !== 'image' ? (
          <Field label="Tiskový vzor" className="mt-5">{() => <div role="radiogroup" aria-label="Tiskový vzor" className="grid grid-cols-4 gap-2">{PATTERNS.map((p) => <button key={p} type="button" role="radio" aria-checked={c.pattern === p} onClick={() => put({ pattern: p })} className={`p-1 rounded-lg border-2 ${c.pattern === p ? 'border-brand-600' : 'border-transparent'}`}><MiniCard name="" bg={c.bg} text={c.text} accent="transparent" pattern={p} font={d.font} /><span className="block text-xs mt-1">{PATTERN_LABELS[p]}</span></button>)}</div>}</Field>
        ) : null}
        <div className="grid sm:grid-cols-2 gap-4 mt-5"><Color label="Text" value={c.text} onChange={(text) => put({ text })} /><Color label="Razítka, obal a zvýraznění" value={c.accent} onChange={(accent) => put({ accent })} /></div>
      </Section>
      <Section title="Co je na kartě">
        <Toggle label="Jméno zákazníka" checked={c.showName} onChange={(showName) => put({ showName })} />
        <Toggle label="Stav bodů nebo razítka" checked={c.showBalance} onChange={(showBalance) => put({ showBalance })} />
        <Toggle label="Úroveň" checked={c.showTier} onChange={(showTier) => put({ showTier })} />
        <Toggle label="Kolik chybí do odměny" checked={c.showProgress} onChange={(showProgress) => put({ showProgress })} />
        {d.logo ? <label className="block text-sm pt-3">Velikost loga<input type="range" min={0.5} max={2} step={0.05} value={c.logoSize} onChange={(e) => put({ logoSize: Number(e.target.value) })} className="w-full accent-brand-600 h-11" /></label> : null}
      </Section>
      <Section title="Animace">
        <Toggle label="Pohyb a animace" hint="Kdo má v telefonu omezený pohyb, animace neuvidí." checked={d.animations.enabled} onChange={(enabled) => set({ animations: { ...d.animations, enabled } })}>
          <Seg label="Intenzita" value={d.animations.intensity} onChange={(intensity) => set({ animations: { ...d.animations, intensity } })} options={[{ id: 'subtle', label: 'Jemné' }, { id: 'normal', label: 'Běžné' }, { id: 'rich', label: 'Výrazné' }]} />
        </Toggle>
      </Section>
    </>
  );
}

function Texts() {
  const { d, set, draft, change } = useDesign();
  const [lang, setLang] = useState<'texts' | 'textsEn'>('texts');
  const t = d[lang];
  const put = (p: Partial<D['texts']>) => set({ [lang]: { ...t, ...p } } as Partial<D>);
  const con = (p: Partial<D['contact']>) => set({ contact: { ...d.contact, ...p } });
  const swap = (i: number, j: number) => { const b = [...d.blocks]; [b[i], b[j]] = [b[j], b[i]]; set({ blocks: b }); };
  return (
    <>
      <Section title="Název programu"><Text label="Název" value={draft.name} maxLength={60} path="name" onChange={(name) => change((c) => ({ ...c, name }))} /></Section>
      <Section title="Texty na stránce" hint="Prázdné pole vyplníme podle vašich pravidel." action={<Seg label="Jazyk" value={lang} onChange={setLang} options={[{ id: 'texts', label: 'Česky' }, { id: 'textsEn', label: 'Anglicky' }]} />}>
        <div className="space-y-4">
          <Text label="Nadpis" value={t.headline} maxLength={90} placeholder="Každý 10. nákup zdarma" onChange={(headline) => put({ headline })} />
          <Text label="Úvod" value={t.welcome} rows={2} maxLength={600} onChange={(welcome) => put({ welcome })} />
          <Text label="Jak to funguje" value={t.how} rows={3} maxLength={1500} onChange={(how) => put({ how })} />
          <Text label="Tlačítko" value={t.cta} maxLength={40} placeholder="Získat kartu" onChange={(cta) => put({ cta })} />
        </div>
      </Section>
      <Section title="Části stránky">
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {d.blocks.map((b, i) => (
            <li key={b.id} className="flex items-center gap-1 py-1">
              <span className="flex-1 min-w-0"><Toggle label={BLOCK_LABELS[b.id]} checked={b.visible} onChange={(visible) => set({ blocks: d.blocks.map((x) => (x.id === b.id ? { ...x, visible } : x)) })} /></span>
              <button type="button" aria-label={`${BLOCK_LABELS[b.id]}: posunout nahoru`} disabled={i === 0} onClick={() => swap(i, i - 1)} className="w-11 h-11 grid place-items-center disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
              <button type="button" aria-label={`${BLOCK_LABELS[b.id]}: posunout dolů`} disabled={i === d.blocks.length - 1} onClick={() => swap(i, i + 1)} className="w-11 h-11 grid place-items-center disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Kontakty">
        <div className="grid sm:grid-cols-2 gap-4">
          <Text label="Telefon" type="tel" value={d.contact.phone} onChange={(phone) => con({ phone })} />
          <Text label="E-mail" type="email" value={d.contact.email} path="design.contact.email" onChange={(email) => con({ email })} />
          <Text label="Adresa" value={d.contact.address} onChange={(address) => con({ address })} className="sm:col-span-2" />
          <Text label="Otevírací doba" value={d.contact.hours} rows={3} onChange={(hours) => con({ hours })} className="sm:col-span-2" />
          <Text label="Web" value={d.contact.web} path="design.contact.web" placeholder="https://" onChange={(web) => con({ web })} />
          <Text label="Instagram" value={d.contact.instagram} path="design.contact.instagram" placeholder="https://" onChange={(instagram) => con({ instagram })} />
          <Text label="Facebook" value={d.contact.facebook} path="design.contact.facebook" placeholder="https://" onChange={(facebook) => con({ facebook })} />
          <Text label="TikTok" value={d.contact.tiktok} path="design.contact.tiktok" placeholder="https://" onChange={(tiktok) => con({ tiktok })} />
        </div>
      </Section>
      <Faq />
    </>
  );
}
/** Rozepsaná otázka bez odpovědi se neukládá, aby neblokovala zbytek konceptu. */
function Faq() {
  const { d, set } = useDesign();
  const [rows, setRows] = useState(d.faq);
  const put = (r: typeof rows) => { setRows(r); const full = r.filter((x) => x.q.trim() && x.a.trim()); if (JSON.stringify(full) !== JSON.stringify(d.faq)) set({ faq: full }); };
  return (
    <Section title="Časté dotazy" action={<Btn disabled={rows.length >= 20} onClick={() => setRows([...rows, { q: '', a: '' }])}>Přidat dotaz</Btn>}>
      {rows.length ? <ul className="space-y-5">{rows.map((f, i) => (
        <li key={i} className="space-y-2">
          <input aria-label="Dotaz" placeholder="Dotaz" maxLength={200} value={f.q} onChange={(e) => put(rows.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))} className={inputClass} />
          <textarea aria-label="Odpověď" placeholder="Odpověď" rows={2} maxLength={1000} value={f.a} onChange={(e) => put(rows.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} className={inputClass} />
          <Btn tone="danger" onClick={() => put(rows.filter((_, j) => j !== i))}>Smazat</Btn>
        </li>
      ))}</ul> : <Empty>Zatím žádné. Část se na stránce neukazuje.</Empty>}
    </Section>
  );
}

function Gallery() {
  const { d, set, program } = useDesign();
  const g = d.gallery;
  const put = (p: Partial<D['gallery']>) => set({ gallery: { ...g, ...p } });
  return (
    <>
      <Section title="Pozadí">
        <Toggle label="Jiné pozadí než karta" checked={!!g.bg} onChange={(on) => put({ bg: on ? { ...d.card.bg } : null })}>{g.bg ? <BgFields kind="gallery" value={g.bg} onChange={(bg) => put({ bg })} /> : null}</Toggle>
        <div className="pt-3"><Color label="Text" value={g.text} onChange={(text) => put({ text })} /></div>
      </Section>
      <Section title="Logo a texty">
        <div className="space-y-4">
          <Seg label="Umístění loga" value={g.logoPosition} onChange={(logoPosition) => put({ logoPosition })} options={[{ id: 'left', label: 'Vlevo' }, { id: 'center', label: 'Uprostřed' }, { id: 'right', label: 'Vpravo' }]} />
          <label className="block text-sm">Velikost loga<input type="range" min={0.5} max={2} step={0.05} value={g.logoSize} onChange={(e) => put({ logoSize: Number(e.target.value) })} className="w-full accent-brand-600 h-11" /></label>
          <Text label="Nahoře" value={g.title} maxLength={40} onChange={(title) => put({ title })} />
          <Text label="Dole" value={g.footer} maxLength={80} onChange={(footer) => put({ footer })} />
          <Text label="Text u stavu bodů" value={g.statusText} maxLength={80} onChange={(statusText) => put({ statusText })} hint={`Adresu ${program.slug ? `vernostni.uctarna.eu/${program.slug}/karta` : 'karty'} doplníme sami. Prázdné pole vrátí výchozí text.`} />
        </div>
      </Section>
      <Section title="Kód a údaje">
        <Pick label="Kód" value={g.code} onChange={(code) => put({ code })} options={[{ id: 'ean', label: 'Čárový kód (EAN-13)' }, { id: 'qr', label: 'QR kód' }, { id: 'both', label: 'Oba' }]} />
        <Toggle label="Jméno zákazníka" hint="Zákazník ho může při ukládání skrýt." checked={g.showName} onChange={(showName) => put({ showName })} />
        <Toggle label="Stav bodů k datu uložení" checked={g.showDate} onChange={(showDate) => put({ showDate })} />
      </Section>
    </>
  );
}

function Wallet() {
  const { d, set } = useDesign();
  const w = d.wallet;
  const put = (p: Partial<D['wallet']>) => set({ wallet: { ...w, ...p } });
  return (
    <>
      <Section title="Apple a Google Wallet" hint="Zákazníkům zatím nic neukazujeme. Co tu nastavíte, použije se hned po spuštění. Wallet neumí vzory, přechody ani animace.">
        <div className="grid sm:grid-cols-3 gap-4"><Color label="Pozadí" value={w.background} onChange={(background) => put({ background })} /><Color label="Text" value={w.foreground} onChange={(foreground) => put({ foreground })} /><Color label="Popisky" value={w.label} onChange={(label) => put({ label })} /></div>
        <div className="mt-4"><ImageField label="Pruhový obrázek" hint="1125 × 432 px" kind="strip" value={d.strip} onRemove={() => set({ strip: null })} /></div>
      </Section>
      <Section title="Popisky a zadní strana">
        <div className="grid sm:grid-cols-2 gap-4"><Text label="Popisek stavu" placeholder="Body" value={w.balanceLabel} maxLength={20} onChange={(balanceLabel) => put({ balanceLabel })} /><Text label="Popisek úrovně" value={w.tierLabel} maxLength={20} onChange={(tierLabel) => put({ tierLabel })} /></div>
        <div className="mt-4"><Text label="Zadní strana" rows={4} maxLength={2000} value={w.backText} onChange={(backText) => put({ backText })} hint="Odkaz na vaši stránku, podmínky a kontakty doplníme." /></div>
      </Section>
    </>
  );
}

function Issues({ config }: { config: ProgramConfig }) {
  const { set, logo, d } = useDesign();
  const issues = useMemo(() => checkDesign(config.design, config.tiers, logo), [config, logo]).filter((i) => i.field !== 'logo' || d.logo);
  if (!issues.length) return null;
  return (
    <ul className="space-y-2" aria-label="Kontrola čitelnosti">
      {issues.map((i) => <li key={i.field + i.message} className={`flex items-center justify-between gap-3 text-sm rounded-lg px-3 py-2 ${i.level === 'error' ? 'bg-red-50 text-red-900 dark:bg-red-900/30 dark:text-red-100' : 'bg-amber-50 text-amber-950 dark:bg-amber-900/30 dark:text-amber-100'}`}><span>{i.message}</span>{i.fix ? <Btn tone="text" onClick={() => set(setPath(d, i.field, i.fix))}><span className="w-4 h-4 border border-black/20" style={{ background: i.fix }} />Opravit</Btn> : null}</li>)}
    </ul>
  );
}

export function Design() {
  const { draft, program } = useAdmin();
  const [part, setPart] = useState<Part>('look');
  const [screen, setScreen] = useState<'page' | 'card'>('page');
  const [tier, setTier] = useState('');
  const [show, setShow] = useState(false);
  const web = part !== 'gallery' && part !== 'wallet';
  const preview = web ? (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Seg label="Obrazovka" value={screen} onChange={setScreen} options={[{ id: 'page', label: 'Stránka' }, { id: 'card', label: 'Karta zákazníka' }]} />
        {draft.tiers.length && screen === 'card' ? <Pick inline label="Úroveň" value={tier} onChange={setTier} options={[{ id: '', label: 'Základní' }, ...draft.tiers.map((t) => ({ id: t.id, label: t.name }))]} /> : null}
      </div>
      <div className="grid sm:grid-cols-[minmax(0,1fr)_minmax(0,2.35fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.9fr)] gap-4 items-start">
        <Frame program={program} config={draft} screen={screen} device="mobile" tierId={tier || null} />
        <div className="hidden sm:block"><Frame program={program} config={draft} screen={screen} device="desktop" tierId={tier || null} /></div>
      </div>
    </div>
  ) : part === 'gallery' ? (
    <div className="grid grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] gap-4 items-start"><ServerImage program={program} what="gallery-card" alt="Karta na šířku" className="w-full rounded-lg" /><ServerImage program={program} what="gallery-phone" alt="Karta na výšku pro telefon" className="w-full rounded-lg" /></div>
  ) : <ServerImage program={program} what="wallet" alt="Karta ve Walletu" className="w-full max-w-sm mx-auto" />;
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-6 items-start">
      <div className="space-y-6 min-w-0">
        <div role="tablist" aria-label="Části vzhledu" className="flex gap-x-5 overflow-x-auto scrollbar-hide border-b border-gray-200 dark:border-gray-700">
          {PARTS.map((p) => <button key={p.id} type="button" role="tab" aria-selected={part === p.id} onClick={() => setPart(p.id)} className={`shrink-0 min-h-[44px] whitespace-nowrap text-sm border-b-2 -mb-px ${part === p.id ? 'border-brand-600 font-semibold text-gray-900 dark:text-white' : 'border-transparent text-gray-600 dark:text-gray-400'}`}>{p.label}</button>)}
        </div>
        <Issues config={draft} />
        {part === 'look' ? <Look /> : part === 'card' ? <CardPart /> : part === 'texts' ? <Texts /> : part === 'gallery' ? <Gallery /> : <Wallet />}
      </div>
      <aside aria-label="Náhled" className={`min-w-0 lg:sticky lg:top-36 ${show ? 'fixed inset-0 z-[60] bg-gray-50 dark:bg-gray-900 p-4 overflow-y-auto lg:static lg:p-0' : 'hidden lg:block'}`}>
        <div className="lg:hidden flex justify-end mb-3"><Btn tone="main" onClick={() => setShow(false)}>Zpět k úpravám</Btn></div>
        {preview}
        {web ? null : <p className={`${mutedClass} mt-3`}>Náhled se obnoví po uložení, asi za vteřinu.</p>}
      </aside>
      {!show ? <div className="lg:hidden sticky bottom-4 z-30 flex justify-center"><Btn tone="main" className="shadow-lg" onClick={() => setShow(true)}>Ukázat náhled</Btn></div> : null}
    </div>
  );
}
