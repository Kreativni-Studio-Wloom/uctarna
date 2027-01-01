import { expect, it, vi } from 'vitest';
import { receiptMatcher } from '@/lib/receiptSearch';
import { receiptHtml } from '@/lib/receiptHtml';
import { rasterReceipt } from '@/lib/receiptRoll';
import { defaultConfig } from '@/lib/loyalty/config';
import type { Sale } from '@/types';

const sale = {
  id: 'abc123456', documentId: 'abc123456', paymentMethod: 'card', totalAmount: 123.5,
  items: [{ productName: 'Čaj <b>', quantity: 1, price: 123.5 }],
  loyalty: { cardId: 'card', label: 'Jiří Černý', programId: 'program', balanceAfter: null },
} as Sale;

it('combines name, card email, product and payment without requiring accents', () => {
  expect(receiptMatcher('cerny caj kartou 123,50')(sale)).toBe(true);
  expect(receiptMatcher('a@example.org karta', ['card'])(sale)).toBe(true);
  expect(receiptMatcher('a@example.org karta', ['another'])(sale)).toBe(false);
  expect(receiptMatcher('cerny hotovost')(sale)).toBe(false);
});

it('keeps receipt content identical and escapes item names', () => {
  const html = receiptHtml(sale, {});
  expect(html).toContain('Čaj &lt;b&gt;');
  expect(html).not.toContain('Černý');
  expect(receiptHtml(sale, {}, true).split('<main>')[1]).toEqual(html.split('<main>')[1]);
  expect(receiptHtml({ ...sale, isTest: true }, {}, true)).toContain('TESTOVACÍ DOKLAD');
});

it.each([384, 576])('packs %i dots into ESC/POS raster rows', width => {
  const data = new Uint8ClampedArray(width * 4).fill(255);
  data[0] = 0;
  const canvas = { width, height: 1, getContext: () => ({ getImageData: () => ({ data }) }) } as unknown as HTMLCanvasElement;
  expect([...rasterReceipt([canvas]).slice(0, 11)]).toEqual([27,64,29,118,48,0,width/8,0,1,0,128]);
});

const state = vi.hoisted(() => ({ enabled: false, card: 'card', saleCard: 'card' }));
vi.mock('@/lib/loyalty/server/http', () => ({ currentCustomer: () => ({ customer: { cards: { program: 'card' } } }) }));
vi.mock('@/lib/loyalty/server/programs', () => ({
  programBySlug: () => ({ program: { id: 'program' } }),
  getProgram: () => ({ id: 'program', published: { showReceipts: state.enabled }, storeIds: ['shop'] }),
}));
vi.mock('@/lib/loyalty/server/cards', () => ({}));
vi.mock('@/lib/loyalty/server/core', () => ({
  storeDoc: vi.fn(), saleDoc: vi.fn(),
  txCol: () => ({ doc: (id: string) => ({ get: () => ({ data: () => ({
    id, saleId: id, storeId: 'shop', cardId: state.card, type: 'purchase', discounts: [],
  }) }) }) }),
  db: { getAll: () => [{ exists: true, data: () => ({}) }, { data: () => ({
    ...sale, loyalty: { ...sale.loyalty, cardId: state.saleCard },
  }) }] },
}));

it('checks the published switch and ownership of both transaction and receipt on every open', async () => {
  const { GET } = await import('@/app/api/loyalty/receipt/route');
  const read = () => GET(new Request('https://example.org/api/loyalty/receipt?slug=shop&tx=abc123456'));
  expect(defaultConfig('Shop').showReceipts).toBe(false);
  expect((await read()).status).toBe(404);
  state.enabled = true;
  expect((await read()).status).toBe(200);
  state.card = 'other';
  expect((await read()).status).toBe(404);
  state.card = 'card';
  state.saleCard = 'other';
  expect((await read()).status).toBe(404);
});
