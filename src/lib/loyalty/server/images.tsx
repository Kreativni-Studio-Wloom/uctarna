import 'server-only';
import { pageTexts, slotLabels } from '../present';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import type { CSSProperties, ReactElement } from 'react';
import { formatBalance, unitLabel, type Background, type Design, type FontId, type ProgramConfig } from '../config';
import { formatCardNumber, staticQr } from '../codes';
import { contrast, mix, readableOn } from '../colors';
import { activeRewards, cardProgress, describeAuto, describeEffect, rewardProgress, tierFor } from '../engine';
import { patternUri, stampTurn, type Pattern } from '../pattern';
import { eanSvg, qrSvg, svgUri } from '../qr';
import { sha256, type CardDoc, type ProgramDoc } from './core';
import { readAsset } from './assets';
import { programUrl } from './programs';

/*
 * Generátor obrázků: karta do galerie, náhledy pro editor a MCP, obrázek pro sdílení odkazu,
 * plakáty s QR. Běží na serveru, takže výsledek je na všech telefonech stejný a s českými fonty.
 */

const fontCache = new Map<string, Promise<Buffer>>();
const readFont = (f: string) => {
  let p = fontCache.get(f);
  if (!p) fontCache.set(f, (p = readFile(path.join(process.cwd(), 'public/fonts/loyalty', f))));
  return p;
};
/** Výchozí styl textů je Hanken; písmo podniku se používá na názvy. Obě znakové sady kvůli diakritice. */
async function fontsFor(font: FontId) {
  const ids = [...new Set<FontId>([font, 'hanken'])];
  return (await Promise.all(ids.flatMap((id) => ([400, 700] as const).flatMap((weight) => (['latin', 'latin-ext'] as const).map(async (set) => ({ name: set === 'latin' ? id : `${id}-ext`, data: await readFont(`${id}-${set}-${weight}.woff`), weight, style: 'normal' as const }))))));
}
const family = (f: FontId) => `${f}, ${f}-ext, hanken, hanken-ext`;

async function render(el: ReactElement, width: number, height: number, font: FontId): Promise<Buffer> {
  const res = new ImageResponse(el, { width, height, fonts: await fontsFor(font) });
  return Buffer.from(await res.arrayBuffer());
}

export async function assetUri(id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const a = await readAsset(id);
  return a ? `data:${a.mime};base64,${a.data.toString('base64')}` : null;
}

export interface CardFace {
  name: string;
  number: string;
  /** Obsah velkého QR karty */
  qr: string;
  balance: number;
  lifetime: number;
}
export const SAMPLE: CardFace = { name: 'Jana Nováková', number: '2901234567896', qr: staticQr('ABCDEFGHJKMNPQRSTVWXAB'), balance: 70, lifetime: 120 };
export const sampleFor = (c: ProgramConfig): CardFace => ({ ...SAMPLE, balance: c.mode === 'stamps' ? Math.max(1, Math.round(c.stamps.goal * 0.7)) : 70 });

interface Look {
  bg: Background;
  text: string;
  accent: string;
  image: string | null;
  pattern: Pattern;
}
/** Vzhled karty podle úrovně: Gold může mít vlastní barvy i obrázek. */
async function cardLook(c: ProgramConfig, lifetime: number, override?: Background | null): Promise<Look> {
  const d = c.design;
  const tier = tierFor(c, lifetime);
  let bg = override ?? d.card.bg;
  if (!override && tier) {
    if (tier.cardImage) bg = { ...bg, type: 'image', image: tier.cardImage };
    else if (tier.cardColor) bg = { ...bg, type: tier.cardColor2 ? 'gradient' : 'color', color: tier.cardColor, color2: tier.cardColor2 ?? tier.cardColor };
  }
  return { bg, text: d.card.text, accent: d.card.accent, pattern: bg.type === 'image' ? 'none' : d.card.pattern, image: bg.type === 'image' ? await assetUri(bg.image) : null };
}
const bgStyle = (b: Background): CSSProperties => (b.type === 'gradient' ? { backgroundImage: `linear-gradient(${b.angle}deg, ${b.color}, ${b.color2})` } : { backgroundColor: b.color });

/** Fotka přes celou plochu + ztmavení, ať je text vždy čitelný. */
function Backdrop({ look, w, h, text }: { look: Look; w: number; h: number; text: string }) {
  const pattern = patternUri(look.pattern, text, w, h);
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  if (pattern) return <img src={pattern} width={w} height={h} style={{ position: 'absolute', top: 0, left: 0 }} />;
  if (!look.image) return null;
  const veil = contrast(text, '#000000') > contrast(text, '#FFFFFF') ? 'rgba(0,0,0,0.42)' : 'rgba(255,255,255,0.55)';
  return (
    <div style={{ position: 'absolute', top: 0, left: 0, width: w, height: h, display: 'flex' }}>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
      <img src={look.image} width={w} height={h} style={{ objectFit: 'cover' }} />
      <div style={{ position: 'absolute', top: 0, left: 0, width: w, height: h, backgroundColor: veil }} />
    </div>
  );
}
function Logo({ src, name, height, maxWidth, color, font }: { src: string | null; name: string; height: number; maxWidth: number; color: string; font: FontId }) {
  if (!src) return <div style={{ display: 'flex', fontFamily: family(font), fontWeight: 700, fontSize: height * 0.52, color, maxWidth, lineHeight: 1.1 }}>{name}</div>;
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img src={src} style={{ height, maxWidth, objectFit: 'contain' }} />;
}
/** Logo s rozměry (satori je potřebuje znát předem). */
async function fitLogo(id: string | null, maxW: number, maxH: number): Promise<{ src: string; w: number; h: number } | null> {
  if (!id) return null;
  const a = await readAsset(id);
  if (!a) return null;
  const k = Math.min(maxW / a.width, maxH / a.height);
  return { src: `data:${a.mime};base64,${a.data.toString('base64')}`, w: Math.round(a.width * k), h: Math.round(a.height * k) };
}
function Mark({ logo, name, size, maxWidth, color, font }: { logo: { src: string; w: number; h: number } | null; name: string; size: number; maxWidth: number; color: string; font: FontId }) {
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  if (logo) return <img src={logo.src} width={logo.w} height={logo.h} />;
  return <Logo src={null} name={name} height={size} maxWidth={maxWidth} color={color} font={font} />;
}

/** Kód karty: vždy černá na bílém poli s ochranným okrajem. */
function Code({ kind, face, module }: { kind: 'ean' | 'qr'; face: CardFace; module: number }) {
  if (kind === 'qr') {
    const size = Math.round(module * 52);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', backgroundColor: '#fff', borderRadius: 24, padding: 24 }}>
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
        <img src={svgUri(qrSvg(face.qr, { margin: 2, size }))} width={size} height={size} />
        <div style={{ display: 'flex', marginTop: 10, color: '#000', fontFamily: 'hanken', fontWeight: 700, fontSize: module * 4.2, letterSpacing: 2 }}>{formatCardNumber(face.number)}</div>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', backgroundColor: '#fff', borderRadius: 24, padding: `${module * 3}px 0 ${module * 2}px` }}>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
      <img src={svgUri(eanSvg(face.number, { module, height: module * 34 }))} width={module * 113} height={module * 34} />
      <div style={{ display: 'flex', marginTop: module, color: '#000', fontFamily: 'hanken', fontWeight: 700, fontSize: module * 5.2, letterSpacing: 3 }}>{formatCardNumber(face.number)}</div>
    </div>
  );
}

/** Malý QR „Stav bodů“: menší, v barvě podniku, s popiskem – ať si ho pokladní nesplete s kartou. */
function Status({ url, color, text, size }: { url: string; color: string; text: string; size: number }) {
  const ink = contrast(color, '#ffffff') >= 4.5 ? color : '#1d211f';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div style={{ display: 'flex', backgroundColor: '#fff', borderRadius: 16, padding: 8, border: `4px dashed ${ink}` }}>
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
        <img src={svgUri(qrSvg(url, { margin: 2, size, color: ink }))} width={size} height={size} />
      </div>
      <div style={{ display: 'flex', marginTop: 8, color: text, fontSize: size * 0.17, fontWeight: 700 }}>Stav bodů</div>
    </div>
  );
}
const shortUrl = (u: string) => u.replace(/^https?:\/\//, '');
const today = () => new Date().toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' });

export type GalleryFormat = 'card' | 'phone';
export const GALLERY_SIZE: Record<GalleryFormat, [number, number]> = { card: [1500, 946], phone: [1080, 1920] };

export async function galleryImage(p: Pick<ProgramDoc, 'slug' | 'id'>, c: ProgramConfig, face: CardFace, format: GalleryFormat, o: { hideName?: boolean } = {}): Promise<Buffer> {
  const g = c.design.gallery;
  const look = await cardLook(c, face.lifetime, g.bg);
  const [W, H] = GALLERY_SIZE[format];
  const url = programUrl(p, '/karta');
  const statusUrl = shortUrl(url);
  const name = g.showName && !o.hideName ? face.name : '';
  const date = g.showDate ? `${formatBalance(face.balance, c.mode)} · stav k ${today()}` : '';
  const code: 'ean' | 'qr' = g.code === 'qr' ? 'qr' : 'ean';
  const align = { left: 'flex-start', center: 'center', right: 'flex-end' }[g.logoPosition] as CSSProperties['alignItems'];
  const title = { display: 'flex', fontFamily: family(c.design.font), fontWeight: 700, color: g.text } as const;

  if (format === 'card') {
    const logo = await fitLogo(c.design.logo, 560 * g.logoSize, 130 * g.logoSize);
    return render(
      <div style={{ width: W, height: H, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '56px 64px 48px', color: g.text, fontFamily: 'hanken, hanken-ext', position: 'relative', ...bgStyle(look.bg) }}>
        <Backdrop look={look} w={W} h={H} text={g.text} />
        <div style={{ display: 'flex', flexDirection: g.logoPosition === 'right' ? 'row-reverse' : 'row', justifyContent: g.logoPosition === 'center' ? 'center' : 'space-between', alignItems: 'center', width: '100%' }}>
          <Mark logo={logo} name={c.name} size={110 * g.logoSize} maxWidth={820} color={g.text} font={c.design.font} />
          {g.logoPosition === 'center' ? null : <div style={{ ...title, fontSize: 44, maxWidth: 560, textAlign: g.logoPosition === 'right' ? 'left' : 'right' }}>{g.title.slice(0, 40)}</div>}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {name ? <div style={{ display: 'flex', fontSize: 46, fontWeight: 700 }}>{name.slice(0, 32)}</div> : null}
          {date ? <div style={{ display: 'flex', fontSize: 30, marginTop: 6 }}>{date}</div> : null}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <Code kind={code} face={face} module={code === 'qr' ? 7 : 8} />
          {g.code === 'both' ? <Code kind="qr" face={face} module={4.4} /> : null}
          <Status url={url} color={look.bg.color} text={g.text} size={g.code === 'both' ? 124 : 176} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 27 }}>
          <div style={{ display: 'flex', maxWidth: g.footer ? 940 : 1360, flexWrap: 'wrap' }}>{`${g.statusText} ${statusUrl}`}</div>
          {g.footer ? <div style={{ display: 'flex', maxWidth: 400, textAlign: 'right' }}>{g.footer}</div> : null}
        </div>
      </div>, W, H, c.design.font);
  }
  // Na výšku: horní třetina zůstává volná pro hodiny na zamykací obrazovce, spodek pro svítilnu.
  const logo = await fitLogo(c.design.logo, 760 * g.logoSize, 190 * g.logoSize);
  return render(
    <div style={{ width: W, height: H, display: 'flex', flexDirection: 'column', alignItems: 'center', color: g.text, fontFamily: 'hanken, hanken-ext', position: 'relative', padding: '610px 72px 0', ...bgStyle(look.bg) }}>
      <Backdrop look={look} w={W} h={H} text={g.text} />
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: align, width: '100%' }}>
        <Mark logo={logo} name={c.name} size={150 * g.logoSize} maxWidth={930} color={g.text} font={c.design.font} />
        <div style={{ ...title, fontSize: 46, marginTop: 26 }}>{g.title}</div>
        {name ? <div style={{ display: 'flex', fontSize: 38, marginTop: 8 }}>{name.slice(0, 32)}</div> : null}
        {date ? <div style={{ display: 'flex', fontSize: 30, marginTop: 6 }}>{date}</div> : null}
      </div>
      <div style={{ display: 'flex', marginTop: 40 }}><Code kind={code} face={face} module={8} /></div>
      <div style={{ display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between', marginTop: 40 }}>
        <div style={{ display: 'flex', flexDirection: 'column', fontSize: 30, lineHeight: 1.4, maxWidth: 680 }}>
          <div style={{ display: 'flex' }}>{g.statusText}</div>
          <div style={{ display: 'flex', fontWeight: 700, wordBreak: 'break-all' }}>{statusUrl}</div>
          {g.footer ? <div style={{ display: 'flex', marginTop: 8 }}>{g.footer}</div> : null}
        </div>
        <Status url={url} color={look.bg.color} text={g.text} size={150} />
      </div>
    </div>, W, H, c.design.font);
}

/* ————— Karta na webu, stránka, Wallet ————— */

function CardFaceView({ c, look, logo, face, w }: { c: ProgramConfig; look: Look; logo: { src: string; w: number; h: number } | null; face: CardFace; w: number }) {
  const k = w / 700;
  const h = Math.round(w / 1.586);
  const tier = tierFor(c, face.lifetime);
  const slot = cardProgress(c, { balance: face.balance, granted: {} });
  const goalNext = rewardProgress(c, face.balance).next;
  const next = slot ?? (goalNext ? { name: goalNext.name, remaining: goalNext.cost - face.balance } : null);
  const labels = slotLabels(c);
  const d = c.design.card;
  const dots = c.mode === 'stamps' ? c.stamps.goal : 0;
  return (
    <div style={{ width: w, height: h, borderRadius: 34 * k, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 40 * k, position: 'relative', overflow: 'hidden', color: look.text, ...bgStyle(look.bg) }}>
      <Backdrop look={look} w={w} h={h} text={look.text} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Mark logo={logo} name={c.name} size={72 * k} maxWidth={420 * k} color={look.text} font={c.design.font} />
        {d.showTier && tier ? <div style={{ display: 'flex', fontSize: 28 * k, fontWeight: 700, color: look.accent }}>{tier.name}</div> : null}
      </div>
      {dots > 0 && dots <= 20 ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 * k, width: Math.ceil(dots / 2) * 62 * k + 10 }}>
          {Array.from({ length: dots }, (_, i) => (i < face.balance ? (
            <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 50 * k, height: 50 * k, borderRadius: 99, backgroundColor: look.accent, color: readableOn(look.accent), fontFamily: family(c.design.font), fontWeight: 700, fontSize: 28 * k, transform: `rotate(${stampTurn(i)}deg)` }}>{c.name.trim().charAt(0).toUpperCase()}</div>
          ) : (
            <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 50 * k, height: 50 * k, borderRadius: 99, border: `${2 * k}px solid ${look.text}`, fontSize: labels.some((x) => x.at === i + 1) ? 14 * k : 20 * k, fontWeight: labels.some((x) => x.at === i + 1) ? 700 : 400, opacity: labels.some((x) => x.at === i + 1) ? 1 : 0.6, ...(labels.some((x) => x.at === i + 1) ? { color: look.accent, borderColor: look.accent } : {}) }}>{labels.find((x) => x.at === i + 1)?.label ?? String(i + 1)}</div>
          )))}
        </div>
      ) : null}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {d.showBalance ? <div style={{ display: 'flex', alignItems: 'baseline', fontFamily: family(c.design.font), fontWeight: 700, fontSize: 76 * k, lineHeight: 1 }}>{String(face.balance)}<div style={{ display: 'flex', fontSize: 28 * k, marginLeft: 12 * k }}>{unitLabel(face.balance, c.mode)}</div></div> : null}
          {d.showName ? <div style={{ display: 'flex', fontSize: 28 * k, marginTop: 14 * k }}>{face.name}</div> : null}
        </div>
        {d.showProgress && next ? <div style={{ display: 'flex', fontSize: 24 * k, maxWidth: 300 * k, textAlign: 'right' }}>{`Ještě ${formatBalance(next.remaining, c.mode)}: ${next.name}`}</div> : null}
      </div>
    </div>
  );
}

export async function cardImage(c: ProgramConfig, face = sampleFor(c), width = 1000): Promise<Buffer> {
  const look = await cardLook(c, face.lifetime);
  const k = width / 700;
  const logo = await fitLogo(c.design.logo, 360 * k * c.design.card.logoSize, 84 * k * c.design.card.logoSize);
  return render(<div style={{ display: 'flex', width, height: Math.round(width / 1.586), fontFamily: 'hanken, hanken-ext' }}><CardFaceView c={c} look={look} logo={logo} face={face} w={width} /></div>, width, Math.round(width / 1.586), c.design.font);
}

/** Úvodní texty stránky; prázdné pole v editoru = rozumný výchozí text. */
export async function pageImage(p: Pick<ProgramDoc, 'slug' | 'id'>, c: ProgramConfig, device: 'mobile' | 'desktop'): Promise<Buffer> {
  const d: Design = c.design;
  const W = device === 'mobile' ? 780 : 1440;
  const H = device === 'mobile' ? 1688 : 1000;
  const m = device === 'mobile';
  const face = sampleFor(c);
  const cardW = m ? 660 : 560;
  const k = cardW / 700;
  const [look, cover, logo, cardLogo] = await Promise.all([cardLook(c, face.lifetime), assetUri(d.cover), fitLogo(d.logo, 300, 90), fitLogo(d.logo, 360 * k * d.card.logoSize, 84 * k * d.card.logoSize)]);
  const t = pageTexts(c);
  const items = [...describeAuto(c).map((r) => ({ a: r.name, b: r.text === r.name ? '' : r.text })), ...activeRewards(c).map((r) => ({ a: r.name, b: `${formatBalance(r.cost, c.mode)} · ${describeEffect(r.effect)}` }))].slice(0, m ? 4 : 4);
  const soft = mix(d.colors.text, d.colors.background, 0.3);
  return render(
    <div style={{ width: W, height: H, display: 'flex', flexDirection: 'column', backgroundColor: d.colors.background, color: d.colors.text, fontFamily: 'hanken, hanken-ext', overflow: 'hidden' }}>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
      {cover ? <img src={cover} width={W} height={m ? 300 : 260} style={{ objectFit: 'cover' }} /> : null}
      <div style={{ display: 'flex', padding: m ? '40px 60px 0' : '40px 100px 0' }}><Mark logo={logo} name={c.name} size={70} maxWidth={500} color={d.colors.text} font={d.font} /></div>
      <div style={{ display: 'flex', flexDirection: m ? 'column' : 'row', alignItems: m ? 'flex-start' : 'center', justifyContent: 'space-between', padding: m ? '44px 60px' : '40px 100px', gap: 50 }}>
        <div style={{ display: 'flex', flexDirection: 'column', maxWidth: m ? 660 : 620 }}>
          <div style={{ display: 'flex', fontFamily: family(d.font), fontWeight: 700, fontSize: m ? 62 : 64, lineHeight: 1.08 }}>{t.headline}</div>
          <div style={{ display: 'flex', fontSize: 30, lineHeight: 1.45, marginTop: 24, color: soft }}>{t.welcome}</div>
          <div style={{ display: 'flex', marginTop: 34 }}><div style={{ display: 'flex', backgroundColor: d.colors.primary, color: readableOn(d.colors.primary), fontWeight: 700, fontSize: 30, padding: '24px 44px', borderRadius: 20 }}>{t.cta}</div></div>
        </div>
        <CardFaceView c={c} look={look} logo={cardLogo} face={face} w={cardW} />
      </div>
      <div style={{ display: 'flex', flexDirection: m ? 'column' : 'row', flexWrap: 'wrap', gap: 20, padding: m ? '0 60px' : '10px 100px' }}>
        {items.map((i) => (
          <div key={i.a} style={{ display: 'flex', flexDirection: 'column', backgroundColor: d.colors.surface, borderRadius: 20, padding: '24px 28px', width: m ? 660 : 590 }}>
            <div style={{ display: 'flex', fontWeight: 700, fontSize: 30 }}>{i.a}</div>
            <div style={{ display: 'flex', fontSize: 25, marginTop: 6, color: soft }}>{i.b}</div>
          </div>
        ))}
      </div>
    </div>, W, H, d.font);
}

/** Jak karta vypadne v Apple Wallet: jednobarevné pozadí, pruhový obrázek, tři pole a QR. */
export async function walletImage(p: Pick<ProgramDoc, 'slug' | 'id'>, c: ProgramConfig): Promise<Buffer> {
  const w = c.design.wallet;
  const face = sampleFor(c);
  const strip = (await assetUri(c.design.strip)) ?? (await assetUri(c.design.cover));
  const logo = await fitLogo(c.design.logo, 320, 90);
  const field = (label: string, value: string) => (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', fontSize: 20, color: w.label, fontWeight: 700 }}>{label.toUpperCase()}</div>
      <div style={{ display: 'flex', fontSize: 34 }}>{value}</div>
    </div>
  );
  const tier = tierFor(c, face.lifetime);
  return render(
    <div style={{ width: 750, height: 1000, display: 'flex', flexDirection: 'column', backgroundColor: w.background, color: w.foreground, fontFamily: 'hanken, hanken-ext', borderRadius: 36, overflow: 'hidden' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '30px 36px', height: 130 }}>
        <Mark logo={logo} name={c.name} size={64} maxWidth={420} color={w.foreground} font="hanken" />
        {field(w.balanceLabel || (c.mode === 'stamps' ? 'Razítka' : 'Body'), String(face.balance))}
      </div>
      <div style={{ display: 'flex', width: 750, height: 288, backgroundColor: c.design.card.bg.color2 }}>
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
        {strip ? <img src={strip} width={750} height={288} style={{ objectFit: 'cover' }} /> : null}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '30px 36px' }}>
        {field('Zákazník', face.name)}
        {tier ? field(w.tierLabel || 'Úroveň', tier.name) : null}
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 20 }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', backgroundColor: '#fff', borderRadius: 20, padding: 24 }}>
          {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
          <img src={svgUri(qrSvg(face.qr, { margin: 1, size: 290 }))} width={290} height={290} />
          <div style={{ display: 'flex', color: '#000', fontSize: 24, marginTop: 10 }}>{formatCardNumber(face.number)}</div>
        </div>
      </div>
    </div>, 750, 1000, 'hanken');
}

/** Náhled odkazu ve WhatsAppu a na sítích. */
export async function ogImage(c: ProgramConfig | null): Promise<Buffer> {
  if (!c) return render(
    <div style={{ width: 1200, height: 630, display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 90, backgroundColor: '#2242B8', color: '#fff', fontFamily: 'hanken, hanken-ext' }}>
      <div style={{ display: 'flex', fontFamily: family('corben'), fontWeight: 700, fontSize: 84, lineHeight: 1.05 }}>Věrnostní karty v telefonu</div>
      <div style={{ display: 'flex', fontSize: 34, marginTop: 28 }}>Jeden účet pro všechny vaše obchody. Účtárna.</div>
    </div>, 1200, 630, 'corben');
  const d = c.design;
  const look = await cardLook(c, 0);
  const k = 540 / 700;
  const [logo, cardLogo] = await Promise.all([fitLogo(d.logo, 360, 110), fitLogo(d.logo, 360 * k, 84 * k)]);
  return render(
    <div style={{ width: 1200, height: 630, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 64px', backgroundColor: d.colors.background, color: d.colors.text, fontFamily: 'hanken, hanken-ext' }}>
      <div style={{ display: 'flex', flexDirection: 'column', width: 480 }}>
        <Mark logo={logo} name={c.name} size={90} maxWidth={460} color={d.colors.text} font={d.font} />
        <div style={{ display: 'flex', fontFamily: family(d.font), fontWeight: 700, fontSize: 50, lineHeight: 1.1, marginTop: 34 }}>{pageTexts(c).headline}</div>
      </div>
      <CardFaceView c={c} look={look} logo={cardLogo} face={{ ...sampleFor(c), name: '' }} w={540} />
    </div>, 1200, 630, d.font);
}

/** Ikona PWA: ikona nebo logo na barvě karty, jinak iniciála. */
export async function iconImage(c: ProgramConfig | null, size: number): Promise<Buffer> {
  const bg = c?.design.card.bg.color ?? '#2242B8';
  const a = c ? await readAsset(c.design.icon ?? c.design.logo ?? '') : null;
  if (a) {
    const inner = Math.round(size * (c!.design.icon ? 0.86 : 0.7));
    const logo = await sharp(a.data).resize(inner, inner, { fit: 'inside' }).png().toBuffer();
    // Tmavé logo na tmavé kartě by zmizelo – pak je podklad bílý.
    const { channels } = await sharp(logo).flatten({ background: bg }).stats();
    const flat = channels.slice(0, 3).every((ch) => ch.stdev < 14);
    return sharp({ create: { width: size, height: size, channels: 3, background: flat ? '#ffffff' : bg } }).composite([{ input: logo, gravity: 'center' }]).png().toBuffer();
  }
  const letter = (c?.name ?? 'Ú').trim().charAt(0).toUpperCase() || 'V';
  return render(<div style={{ width: size, height: size, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: bg, color: readableOn(bg), fontFamily: family(c?.design.font ?? 'corben'), fontWeight: 700, fontSize: size * 0.58 }}>{letter}</div>, size, size, c?.design.font ?? 'corben');
}

/* ————— Tisk QR ————— */

export const POSTERS = { a4: [210, 297], a5: [148, 210], a6: [105, 148], stojanek: [100, 150], samolepka: [100, 100] } as const;
export type PosterFormat = keyof typeof POSTERS;
export const POSTER_LABELS: Record<PosterFormat, string> = { a4: 'Plakát A4', a5: 'Leták A5', a6: 'Kartička A6', stojanek: 'Stojánek na pult 10 × 15 cm', samolepka: 'Samolepka na dveře 10 × 10 cm' };

/** Podklad plakátu bez QR; QR se do PDF kreslí vektorově. Vrací i jeho polohu v mm. */
export async function posterBase(p: Pick<ProgramDoc, 'slug' | 'id'>, c: ProgramConfig, format: PosterFormat, url: string, storeName?: string): Promise<{ png: Buffer; qr: { x: number; y: number; size: number } }> {
  const [mmW, mmH] = POSTERS[format];
  const px = 1400 / mmW;
  const W = 1400;
  const H = Math.round(mmH * px);
  const d = c.design;
  const look = await cardLook(c, 0);
  const square = format === 'samolepka';
  const u = W / 100; // 1 % šířky
  const logo = await fitLogo(d.logo, 56 * u, square ? 15 * u : 20 * u);
  const qrSize = Math.round((square ? 46 : 56) * u);
  const qrX = (W - qrSize) / 2;
  const qrY = Math.round(square ? 25 * u : H * 0.385);
  const t = pageTexts(c);
  const auto = describeAuto(c);
  const best = auto.filter((r) => r.rule.source === 'stamps').pop() ?? auto[0];
  const reward = activeRewards(c)[0];
  const hook = best ? best.text : reward ? `${formatBalance(reward.cost, c.mode)} = ${reward.name}` : t.earn;
  const png = await render(
    <div style={{ width: W, height: H, display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative', color: look.text, fontFamily: 'hanken, hanken-ext', ...bgStyle(look.bg) }}>
      <Backdrop look={look} w={W} h={H} text={look.text} />
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'absolute', top: square ? 6 * u : H * 0.06, left: 0, width: W, padding: `0 ${7 * u}px`, textAlign: 'center' }}>
        <Mark logo={logo} name={c.name} size={16 * u} maxWidth={80 * u} color={look.text} font={d.font} />
        {square ? null : <div style={{ display: 'flex', marginTop: 4 * u, fontFamily: family(d.font), fontWeight: 700, fontSize: 7.8 * u, lineHeight: 1.1, justifyContent: 'center' }}>{hook}</div>}
      </div>
      <div style={{ display: 'flex', position: 'absolute', left: qrX - 3 * u, top: qrY - 3 * u, width: qrSize + 6 * u, height: qrSize + 6 * u, backgroundColor: '#fff', borderRadius: 5 * u }} />
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'absolute', top: qrY + qrSize + (square ? 4.4 : 6.5) * u, left: 0, width: W, padding: `0 ${6 * u}px`, textAlign: 'center' }}>
        <div style={{ display: 'flex', fontWeight: 700, fontSize: (square ? 4.4 : 5) * u }}>Naskenujte a mějte kartu v telefonu</div>
        <div style={{ display: 'flex', fontSize: (square ? 3.4 : 3.8) * u, marginTop: 1.2 * u }}>{`${shortUrl(url)}${storeName ? ` · ${storeName}` : ''}`}</div>
      </div>
    </div>, W, H, d.font);
  return { png, qr: { x: qrX / px, y: qrY / px, size: qrSize / px } };
}

/* ————— Paměť hotových obrázků ————— */

const lru = new Map<string, Buffer>();
export async function cachedImage(key: unknown, make: () => Promise<Buffer>): Promise<{ data: Buffer; etag: string }> {
  const etag = sha256(JSON.stringify(key)).slice(0, 24);
  const hit = lru.get(etag);
  if (hit) return { data: hit, etag };
  const data = await make();
  lru.set(etag, data);
  while (lru.size > 60) lru.delete(lru.keys().next().value!);
  return { data, etag };
}
export const faceOf = (card: CardDoc, qr: string): CardFace => ({ name: card.name, number: card.number, qr, balance: Math.max(0, card.state.balance), lifetime: card.state.lifetime });
