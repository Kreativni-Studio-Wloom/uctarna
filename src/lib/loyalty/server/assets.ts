import 'server-only';
import sharp from 'sharp';
import { audit, col, compact, HttpError, nowIso, rid, type Actor } from './core';
import { assertPublicUrl } from './notify';
import { contentBox, cutBackground, logoColors, plainBackground } from '../logo';
import type { LogoInfo } from '../config';

/*
 * Obrázky podniku. Nahraný soubor se vždy překreslí (sharp) na PNG/JPEG + WebP, takže se nikdy
 * neuloží nic spustitelného; SVG se převede na bitmapu a skripty ani odkazy v něm nepřežijí.
 * Data leží ve Firestore (dokument < 1 MB) a na web jdou z CDN s neměnnou cache.
 */

export const ASSET_KINDS = ['logo', 'icon', 'cover', 'card', 'gallery', 'strip', 'reward'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const MAX_UPLOAD = 4 * 1024 * 1024;
const LIMITS: Record<AssetKind, { w: number; h: number; alpha: boolean }> = {
  logo: { w: 800, h: 800, alpha: true },
  icon: { w: 512, h: 512, alpha: true },
  cover: { w: 1600, h: 900, alpha: false },
  card: { w: 1200, h: 760, alpha: false },
  gallery: { w: 1080, h: 1920, alpha: false },
  // Apple storeCard strip @3x: 1125 × 432
  strip: { w: 1125, h: 432, alpha: false },
  reward: { w: 600, h: 600, alpha: false },
};

export interface AssetMeta {
  id: string;
  kind: AssetKind;
  width: number;
  height: number;
  srcWidth: number;
  srcHeight: number;
  palette: string[];
  /** Rozbor barev, jen u loga */
  logo?: LogoInfo;
  url: string;
}

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();

/** Hlavní barvy: histogram po odstínech, bez průhledných pixelů, bílá a šedé až na konec. */
export async function paletteOf(input: Buffer): Promise<string[]> {
  const { data } = await sharp(input).resize(72, 72, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const buckets = new Map<string, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const key = `${data[i] >> 5},${data[i + 1] >> 5},${data[i + 2] >> 5}`;
    const b = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    b.n++; b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2];
    buckets.set(key, b);
  }
  const list = [...buckets.values()].map((b) => ({ n: b.n, c: [b.r / b.n, b.g / b.n, b.b / b.n].map(Math.round) }));
  const total = list.reduce((s, b) => s + b.n, 0) || 1;
  const score = (b: (typeof list)[number]) => {
    const max = Math.max(...b.c), min = Math.min(...b.c);
    const sat = max ? (max - min) / max : 0;
    return (b.n / total) * (min > 235 ? 0.05 : 0.25 + sat);
  };
  const out: number[][] = [];
  for (const b of list.filter((x) => x.n / total > 0.004).sort((x, y) => score(y) - score(x))) {
    if (out.every((o) => Math.hypot(o[0] - b.c[0], o[1] - b.c[1], o[2] - b.c[2]) > 60)) out.push(b.c);
    if (out.length >= 6) break;
  }
  return out.map(([r, g, b]) => hex(r, g, b));
}

const raw = (b: Buffer) => sharp(b).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

/** Vyřízne jednobarevné pozadí loga (i uvnitř písmen) a vrátí jeho barvu. */
async function removeBackground(input: Buffer): Promise<{ buf: Buffer; bg: string | null }> {
  const { data, info } = await raw(input);
  const bg = plainBackground(data, info.width, info.height);
  if (!bg) {
    if (data.some((v, i) => i % 4 === 3 && v < 128)) return { buf: input, bg: null }; // už průhledné
    throw new HttpError(400, 'bg_not_plain', 'Pozadí loga není jednobarevné, odstranit ho automaticky nejde. Nahrajte PNG s průhledným pozadím.');
  }
  cutBackground(data, info.width, info.height, bg);
  if (!contentBox(data, info.width, info.height)) throw new HttpError(400, 'bg_empty', 'Po odstranění pozadí by z obrázku nic nezbylo.');
  return { buf: await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer(), bg: hex(...bg) };
}
/** Ořízne prázdné okraje, ať logo na kartě není zbytečně malé. */
async function trimEmpty(input: Buffer): Promise<Buffer> {
  const { data, info } = await raw(input);
  const b = contentBox(data, info.width, info.height);
  if (!b || (b.w === info.width && b.h === info.height)) return input;
  return sharp(input).extract({ left: b.x, top: b.y, width: b.w, height: b.h }).png().toBuffer();
}
async function logoInfoOf(buf: Buffer, removed: string | null = null): Promise<LogoInfo> {
  const { data, info } = await raw(await sharp(buf).resize(400, 400, { fit: 'inside', withoutEnlargement: true }).png().toBuffer());
  const { width: w, height: h } = info;
  let clear = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 128) clear++;
  const own = plainBackground(data, w, h);
  const opaque = clear < w * h * 0.02;
  const m = await sharp(buf).metadata();
  return { colors: logoColors(data), opaque, bg: removed ?? (opaque && own ? hex(...own) : null), w: m.width ?? w, h: m.height ?? h };
}

export interface UploadOptions {
  kind: AssetKind;
  /** Ořez v poměru k originálu (0–1) */
  crop?: { x: number; y: number; w: number; h: number } | null;
  removeBackground?: boolean;
}

export async function saveAsset(programId: string, input: Buffer, o: UploadOptions, actor: Actor): Promise<AssetMeta> {
  if (!input.length) throw new HttpError(400, 'empty', 'Soubor je prázdný.');
  if (input.length > MAX_UPLOAD) throw new HttpError(413, 'too_large', 'Obrázek je větší než 4 MB. Zmenšete ho a zkuste to znovu.');
  const lim = LIMITS[o.kind];
  let buf: Buffer;
  let src: { width: number; height: number };
  try {
    const meta = await sharp(input, { limitInputPixels: 50_000_000 }).metadata();
    if (!meta.format || !['png', 'jpeg', 'webp', 'svg', 'gif', 'heif', 'avif', 'tiff'].includes(meta.format)) throw new Error('format');
    // Malé SVG se vykreslí ve vyšší hustotě, ať není rozmazané.
    const density = meta.format === 'svg' ? Math.min(1200, Math.max(72, Math.round((72 * lim.w) / Math.max(1, meta.width ?? lim.w)))) : undefined;
    let img = sharp(input, { limitInputPixels: 50_000_000, density }).rotate();
    const flat = await img.png().toBuffer({ resolveWithObject: true });
    src = { width: flat.info.width, height: flat.info.height };
    img = sharp(flat.data);
    if (o.crop) {
      const c = o.crop;
      const left = Math.max(0, Math.min(src.width - 1, Math.round(c.x * src.width)));
      const top = Math.max(0, Math.min(src.height - 1, Math.round(c.y * src.height)));
      img = img.extract({ left, top, width: Math.max(1, Math.min(src.width - left, Math.round(c.w * src.width))), height: Math.max(1, Math.min(src.height - top, Math.round(c.h * src.height))) });
    }
    buf = await img.resize(lim.w, lim.h, { fit: o.kind === 'icon' ? 'contain' : 'inside', withoutEnlargement: o.kind !== 'icon', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'bad_image', 'Soubor není obrázek, který umíme přečíst. Použijte PNG, JPG, WebP nebo SVG.');
  }
  let removed: string | null = null;
  if (o.removeBackground && lim.alpha) ({ buf, bg: removed } = await removeBackground(buf));
  if (o.kind === 'logo') buf = await trimEmpty(buf);

  // Zmenšuje kvalitu a pak rozměr, dokud se obě podoby nevejdou do jednoho dokumentu.
  let scale = 1;
  let main: Buffer = Buffer.alloc(0), webp: Buffer = Buffer.alloc(0), info = { width: 0, height: 0 };
  const full = await sharp(buf).metadata();
  for (let i = 0; i < 8; i++) {
    const img = sharp(buf).resize(Math.max(16, Math.round(full.width! * scale)));
    const m = lim.alpha ? await img.clone().png({ compressionLevel: 9, palette: i > 1, quality: i > 1 ? 90 : undefined }).toBuffer({ resolveWithObject: true }) : await img.clone().flatten({ background: '#ffffff' }).jpeg({ quality: 84 - i * 4, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    main = m.data;
    info = m.info;
    webp = await img.clone().webp({ quality: 82 - i * 4 }).toBuffer();
    if (main.length + webp.length < 900_000) break;
    scale *= 0.8;
  }
  const small = await sharp(buf).resize(Math.min(640, full.width!)).webp({ quality: 72 }).toBuffer();
  const total = main.length + webp.length + small.length;
  const id = rid(20);
  const palette = await paletteOf(buf);
  const logo = o.kind === 'logo' ? await logoInfoOf(buf, removed) : undefined;
  await col.assets().doc(id).set(compact({ id, programId, kind: o.kind, mime: lim.alpha ? 'image/png' : 'image/jpeg', data: main, webp, small: total < 1_000_000 ? small : undefined, width: info.width, height: info.height, srcWidth: src.width, srcHeight: src.height, palette, logo, bytes: total, createdAt: nowIso() }));
  await audit(null, programId, actor, 'asset.upload', `Nahrán obrázek (${o.kind}, ${info.width} × ${info.height} px)`);
  return { id, kind: o.kind, width: info.width, height: info.height, srcWidth: src.width, srcHeight: src.height, palette, ...(logo ? { logo } : {}), url: `/api/loyalty/asset/${id}` };
}

/** Stáhne obrázek z veřejné adresy (MCP). Hlídá cíl, přesměrování i velikost. */
export async function fetchImage(url: string): Promise<Buffer> {
  let target = url;
  for (let hop = 0; hop < 4; hop++) {
    try { await assertPublicUrl(target); } catch (e) { throw new HttpError(400, 'bad_url', `Obrázek nejde stáhnout: ${(e as Error).message}`); }
    const r = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'Uctarna-Loyalty/1', Accept: 'image/*' } }).catch(() => null);
    if (!r) throw new HttpError(400, 'bad_url', 'Obrázek se nepodařilo stáhnout.');
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { target = new URL(r.headers.get('location')!, target).toString(); continue; }
    if (!r.ok || !r.body) throw new HttpError(400, 'bad_url', `Obrázek se nepodařilo stáhnout (HTTP ${r.status}).`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
      size += c.length;
      if (size > MAX_UPLOAD) throw new HttpError(413, 'too_large', 'Obrázek je větší než 4 MB.');
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }
  throw new HttpError(400, 'bad_url', 'Adresa obrázku přesměrovává příliš mnohokrát.');
}

const toBuffer = (v: unknown): Buffer | null => (v ? Buffer.from(v as Uint8Array) : null);
export async function readAsset(id: string, variant: 'main' | 'webp' | 'small' = 'main'): Promise<{ data: Buffer; mime: string; width: number; height: number; programId: string } | null> {
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) return null;
  const d = (await col.assets().doc(id).get()).data();
  if (!d) return null;
  const alt = variant === 'main' ? null : toBuffer(variant === 'small' ? d.small ?? d.webp : d.webp);
  return { data: alt ?? toBuffer(d.data)!, mime: alt ? 'image/webp' : d.mime, width: d.width, height: d.height, programId: d.programId };
}
export async function assetInfo(id: string | null): Promise<AssetMeta | null> {
  if (!id) return null;
  const d = (await col.assets().doc(id).get()).data();
  // Loga nahraná dřív rozbor nemají, dopočítá se z obrázku.
  return d ? { id, kind: d.kind, width: d.width, height: d.height, srcWidth: d.srcWidth, srcHeight: d.srcHeight, palette: d.palette, ...(d.kind === 'logo' ? { logo: (d.logo as LogoInfo | undefined) ?? (await logoInfoOf(toBuffer(d.data)!)) } : {}), url: `/api/loyalty/asset/${id}` } : null;
}
/** Obrázek smí použít jen program, který ho nahrál. */
export async function assertAssets(programId: string, ids: (string | null | undefined)[]) {
  for (const id of new Set(ids.filter((x): x is string => !!x))) {
    const d = (await col.assets().doc(id).get()).data();
    if (!d || d.programId !== programId) throw new HttpError(400, 'asset_unknown', `Obrázek ${id} neexistuje. Nahrajte ho znovu.`);
  }
}
