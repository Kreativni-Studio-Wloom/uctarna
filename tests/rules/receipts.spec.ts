import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { expect, it, vi } from 'vitest';
import { receiptEan } from '@/lib/receiptCode';
import { POST } from '@/app/api/receipts/route';
import { GET } from '@/app/uctenka/[token]/route';
import { adminDb } from '@/lib/firebase-admin';
import { sendServiceEmail } from '@/lib/mailer';

vi.mock('@/lib/firebase-admin', async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw Error('emulator required');
  const { Firestore } = await import('firebase-admin/firestore');
  return {
    adminDb: new Firestore({ projectId: 'demo-uctarna-rules' }),
    adminAuth: {
      verifyIdToken: async () => ({ uid: 'clerk' }),
      getUser: async () => ({ emailVerified: true, metadata: { creationTime: '2026-01-01' } }),
    },
  };
});
vi.mock('@/lib/employees/server', () => ({ resolveStoreAccess: async () => ({ ownerUid: 'shopkeeper' }) }));
vi.mock('@/lib/mailer', () => ({ sendServiceEmail: vi.fn() }));

const post = (body: object, auth = true) =>
  POST(
    new Request('https://example.org/api/receipts', {
      method: 'POST',
      headers: auth ? { Authorization: 'Bearer test' } : {},
      body: JSON.stringify({ storeId: 'shop', ownerUid: 'shopkeeper', ...body }),
    }),
  );
const openReceipt = (token: string) =>
  GET(new Request('https://example.org/'), { params: Promise.resolve({ token }) });
it('shares a single receipt and serializes concurrent partial refunds', async () => {
  const store = adminDb.doc('users/shopkeeper/stores/shop');
  await store.set({ name: 'Kavárna' });
  const saleId = 'original';
  const sale = store.collection('sales').doc(saleId);
  const data = {
    documentId: 'abc1234567',
    createdAt: new Date(),
    items: [{ productId: 'bread', productName: 'Chléb <script>', quantity: 3, price: 10, cost: 7.777 }],
    customerName: 'PRIVATE',
    totalAmount: 29,
    currency: 'CZK',
    paymentMethod: 'cash',
    discountAmount: 1,
  };
  await sale.set(data);
  const share = { action: 'share', saleId };
  expect((await post(share, false)).status).toBe(401);
  const { url } = await (await post(share)).json();
  const token = url.split('/').pop();
  expect(token).toHaveLength(43);
  expect((await openReceipt(data.documentId)).status).toBe(404);
  const response = await openReceipt(token);
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  const html = await response.text();
  expect(html).toContain('Chléb &lt;script&gt;');
  expect(html).not.toMatch(/PRIVATE|7\.777|shopkeeper|<script>/);
  expect((await post({ ...share, email: 'user@example.org' })).status).toBe(200);
  expect(sendServiceEmail).toHaveBeenCalledOnce();
  const svg = html.match(/<svg.*?<\/svg>/)?.[0];
  const wasm = readFileSync(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: Uint8Array.from(wasm).buffer } });
  const image = await sharp(Buffer.from(svg!))
    .resize(357)
    .flatten({ background: 'white' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const [scan] = await readBarcodes(
    {
      data: new Uint8ClampedArray(image.data),
      width: image.info.width,
      height: image.info.height,
      colorSpace: 'srgb',
    } as ImageData,
    { formats: ['EAN13'] },
  );
  expect(scan.text).toBe(receiptEan(data.documentId));
  const lookup = { action: 'lookup', code: scan.text };
  const expiring = (await (await post(share)).json()).url.split('/').pop();
  await adminDb
    .collection('receiptLinks')
    .doc(createHash('sha256').update(expiring).digest('hex'))
    .update({ expires: 0 });
  expect((await openReceipt(expiring)).status).toBe(404);
  const info = await (await post(lookup)).json();
  expect(info.saleId).toBe(saleId);
  const refund = { action: 'refund', saleId, version: info.version, counts: [2], amount: 1933 };
  expect((await post({ ...refund, amount: 2000 })).status).toBe(409);
  const both = await Promise.all([post(refund), post(refund)]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  const updated = await (await post(lookup)).json();
  expect(updated.lines[0].used).toBe(2);
  expect((await post({ ...refund, version: updated.version })).status).toBe(409);
  expect((await post({ ...refund, version: updated.version, counts: [1], amount: 967 })).status).toBe(200);
  await sale.delete();
  await sale.set(data);
  expect((await openReceipt(token)).status).toBe(404);
}, 60000);
