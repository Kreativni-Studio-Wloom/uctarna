import { writeFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { configSchema, defaultConfig, mergeConfig, type ProgramConfig } from '@/lib/loyalty/config';
import { applyTemplate, TEMPLATES } from '@/lib/loyalty/templates';
import { code128Modules, modulesToPath, parseLoyaltyCode } from '@/lib/loyalty/codes';
import { cardImage, galleryImage, iconImage, ogImage, pageImage, posterBase, SAMPLE, sampleFor, walletImage } from '@/lib/loyalty/server/images';
import { qrFile } from '@/lib/loyalty/server/print';
import type { ProgramDoc } from '@/lib/loyalty/server/core';

vi.mock('@/lib/firebase-admin', () => ({ adminDb: { collection: () => ({ doc: () => ({ get: async () => ({ data: () => undefined, exists: false }) }) }) } }));

const out = process.env.LOYALTY_IMAGES;
const save = (name: string, b: Buffer) => out && writeFileSync(`${out}/${name}`, b);
const wasm = readFileSync(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'));
prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer } });

/** Přečte kódy stejnou knihovnou, jakou používá kamera v košíku; `width` = zmenšení na šířku displeje. */
async function scan(png: Buffer, width: number) {
  const { data, info } = await sharp(png).resize(width).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const r = await readBarcodes({ data: new Uint8ClampedArray(data), width: info.width, height: info.height, colorSpace: 'srgb' } as ImageData, { formats: ['EAN-13', 'QRCode', 'Code128'], tryHarder: true, maxNumberOfSymbols: 5 });
  return r.map((x) => x.text);
}
const p = { id: 'x', slug: 'kavarna-u-mostu', storePages: {}, updatedAt: '1' } as unknown as ProgramDoc;
const cfg = (patch: object = {}, template = 'kavarna'): ProgramConfig => { const c = configSchema.parse(mergeConfig(defaultConfig('Kavárna U Mostu'), { rules: [{ id: 'a', name: 'Desátá káva zdarma', everyN: 10, effect: { type: 'percent', value: 100 } }], rewards: [{ id: 'b', name: 'Zákusek zdarma', cost: 100, effect: { type: 'cheapest' } }], tiers: [{ id: 't', name: 'Štamgast', threshold: 100 }], ...patch })); return { ...c, design: mergeConfig(applyTemplate(c.design, template), (patch as { design?: object }).design) }; };

describe('obrázky karty', () => {
  it.each(['card', 'phone'] as const)('kód z obrázku do galerie (%s) se přečte z displeje telefonu', async (format) => {
    for (const code of ['ean', 'qr', 'both'] as const) {
      const png = await galleryImage(p, cfg({ design: { gallery: { code, footer: 'Těšíme se na vás' } } }), SAMPLE, format);
      save(`gallery-${format}-${code}.png`, png);
      const texts = await scan(png, format === 'card' ? 1100 : 780);
      expect(texts).toContain(code === 'qr' ? SAMPLE.qr : SAMPLE.number);
      // Malý QR vede na stav bodů a pokladna ho za kartu nepovažuje.
      const status = texts.find((t) => t.startsWith('https://'));
      if (code === 'ean') expect(status).toBe('https://vernostni.uctarna.eu/kavarna-u-mostu/karta');
      if (status) expect(parseLoyaltyCode(status)).toEqual({ kind: 'link' });
    }
  });
  it('Code 128 se stejným číslem (Wallet) se přečte', async () => {
    const m = code128Modules(SAMPLE.number);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${(m.length + 40) * 3}" height="200" viewBox="0 0 ${m.length + 40} 66"><rect width="100%" height="100%" fill="#fff"/><path transform="translate(20 8)" d="${modulesToPath(m, 50)}"/></svg>`;
    expect(await scan(await sharp(Buffer.from(svg)).png().toBuffer(), (m.length + 40) * 3)).toEqual([SAMPLE.number]);
  });
  it('QR k tisku vede na stránku obchodu ve všech formátech', async () => {
    const png = await qrFile(p, cfg(), { type: 'png' });
    expect(await scan(png.data, 500)).toEqual(['https://vernostni.uctarna.eu/kavarna-u-mostu']);
    for (const format of ['a4', 'samolepka', 'stojanek'] as const) {
      const pdf = await qrFile(p, cfg(), { type: 'pdf', format });
      expect(pdf.data.subarray(0, 5).toString()).toBe('%PDF-');
      save(`qr-${format}.pdf`, pdf.data);
      save(`poster-${format}.png`, (await posterBase(p, cfg(), format, 'https://vernostni.uctarna.eu/kavarna-u-mostu')).png);
    }
    save('qr.png', png.data);
  });
  it('náhledy pro editor a sdílení', async () => {
    const c = cfg();
    const stamps = cfg({ mode: 'stamps' }, 'pekarna');
    const all = { 'card.png': cardImage(c), 'card-stamps.png': cardImage(stamps), 'page-mobile.png': pageImage(p, c, 'mobile'), 'page-desktop.png': pageImage(p, c, 'desktop'), 'wallet.png': walletImage(p, c), 'og.png': ogImage(c), 'og-0.png': ogImage(null), 'icon.png': iconImage(c, 512) };
    for (const [k, v] of Object.entries(all)) { const b = await v; expect(b.subarray(1, 4).toString()).toBe('PNG'); save(k, b); }
    if (out) for (const t of TEMPLATES) save(`tpl-${t.id}.png`, await cardImage(cfg({}, t.id), sampleFor(c), 600));
  }, 30_000);
});
