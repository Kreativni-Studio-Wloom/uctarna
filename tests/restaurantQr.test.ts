import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { tableMenuUrl, tableQrSvg } from '@/lib/restaurant/tableQr';

it('printed table card decodes to the exact guest URL including case and URL-safe symbols', async () => {
  const wasm = readFileSync(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: Uint8Array.from(wasm).buffer } });
  const token = 'TeSt_A12-b34ZX9C'.repeat(2);
  const url = tableMenuUrl('https://uctarna-sandbox-7f29.vercel.app', token);
  const { data, info } = await sharp(Buffer.from(tableQrSvg(url)))
    .resize(196)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const codes = await readBarcodes(
    {
      data: new Uint8ClampedArray(data),
      width: info.width,
      height: info.height,
      colorSpace: 'srgb',
    } as ImageData,
    { formats: ['QRCode'] },
  );
  expect(codes.map((c) => c.text)).toEqual(['https://uctarna-sandbox-7f29.vercel.app/menu/' + token]);
});
