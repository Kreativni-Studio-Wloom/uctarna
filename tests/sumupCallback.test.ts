import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ uid: null as string | null, pending: null as object | null, record: vi.fn(async (_: { authUid: string | null; cartItems: unknown[] }) => ({ success: true, saleId: 'doc1' })) }));
vi.mock('@/lib/server/plan', () => ({ requirePlan: vi.fn() }));
vi.mock('@/lib/firebase-admin', () => ({
  adminDb: {doc: (path: string) => ({get: async () => ({
    exists: path === 'users/majitel/stores/s1' || path === 'users/majitel/stores/s1/members/prodejce',
    data: () => ({status:'active', permissions:{posSell:true}})
  })})},
}));
vi.mock('@/lib/eet/http', () => ({ authenticate: async () => { if (!h.uid) throw new Error('bad token'); return h.uid; } }));
vi.mock('@/lib/sumupRecord', () => ({ recordSumUpPayment: h.record, recordPendingPayment: async () => h.pending }));

const { POST, GET } = await import('@/app/api/sumup-callback/route');
const body = { status: 'success', foreignTxId: 'doc1', documentId: 'doc1', storeId: 's1', userId: 'majitel', amount: 100, cartItems: [{ productId: 'a', price: 100, quantity: 1 }] };
const post = (over: object = {}, signed = false) => POST(new NextRequest('https://uctarna.eu/api/sumup-callback', { method: 'POST', body: JSON.stringify({ ...body, ...over }), headers: signed ? { authorization: 'Bearer x' } : {} }));

describe('/api/sumup-callback', () => {
  beforeEach(() => { h.uid = null; h.pending = null; h.record.mockClear(); });

  it('přihlášený majitel uloží prodej ze svých dat', async () => {
    h.uid = 'majitel';
    expect((await post({}, true)).status).toBe(200);
    expect(h.record).toHaveBeenCalledWith(expect.objectContaining({ authUid: 'majitel', amount: 100 }));
  });
  it('bez přihlášení, s cizím nebo propadlým tokenem se data z požadavku nepoužijí', async () => {
    expect((await post()).status).toBe(401);
    expect((await post({}, true)).status).toBe(401);
    h.uid = 'nekdo-jiny';
    expect((await post({}, true)).status).toBe(403);
    expect(h.record).not.toHaveBeenCalled();
  });
  it('prodejce smí prodávat jen ve své provozovně a bez nepovolených slev', async () => {
    h.uid = 'prodejce';
    expect((await post({}, true)).status).toBe(200);
    expect((await post({discountAmount:10}, true)).status).toBe(403);
    expect((await post({storeId:'s2'}, true)).status).toBe(404);
    expect(h.record).toHaveBeenCalledTimes(1);
  });
  it('bez přihlášení projde jen platba, kterou založila pokladna', async () => {
    h.pending = { success: true, saleId: 'doc1' };
    expect((await post()).status).toBe(200);
    expect(h.record).not.toHaveBeenCalled();
  });
  it('odmítne cestu místo ID', async () => {
    h.uid = 'majitel';
    expect((await post({ documentId: 'a/b/c' }, true)).status).toBe(400);
  });
  it('GET ze SumUp dál přesměruje na stránku platby', async () => {
    const r = await GET(new NextRequest('https://uctarna.eu/api/sumup-callback?smp-status=success&smp-tx-code=T1&foreign-tx-id=doc1'));
    expect(r.headers.get('location')).toBe('https://uctarna.eu/payment/success?smp-status=success&smp-tx-code=T1&foreign-tx-id=doc1');
  });
});
