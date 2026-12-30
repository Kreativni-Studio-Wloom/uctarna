vi.mock('@/lib/server/plan', () => ({ requirePlan: vi.fn() }));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  sent: [] as { to: string; subject: string; html: string; text: string }[],
  limited: false,
  access: null as null | { isOwner: boolean; permissions: Record<string, boolean> },
}));
vi.mock('@/lib/eet/http', () => ({ authenticate: async (r: Request) => (r.headers.has('authorization') ? 'u1' : null), assertEmailVerified: () => undefined }));
vi.mock('@/lib/firebase-admin', () => ({ adminDb: {}, adminAuth: { getUser: async () => ({ email: 'majitel@example.com' }) } }));
vi.mock('@/lib/mailer', () => ({ sendServiceEmail: async (m: (typeof h.sent)[number]) => void h.sent.push(m) }));
vi.mock('@/lib/loyalty/server/core', async () => { const { HttpError } = await import('@/lib/eet/db'); return { HttpError, rateLimit: async () => { if (h.limited) throw new HttpError(429, 'rate_limited', 'x'); } }; });
vi.mock('@/lib/employees/server', () => ({
  resolveStoreAccess: async () => h.access ?? { isOwner: true, permissions: { reportsView: true, reportsClose: true, reportsProfit: true } },
}));

const { POST } = await import('@/app/api/send-email/route');
const { buildEmailReportData } = await import('@/lib/email');
const report = buildEmailReportData(
  { storeName: 'Kavárna <b>U</b>', period: 'Denní', startDate: '24. 12. 2026', endDate: '24. 12. 2026' },
  { totalSales: 120, salesInCZK: 120, salesInEUR: 0, cashSales: 120, cardSales: 0, qrSales: 0, customerCount: 1, totalCosts: 0, totalProfit: 120 },
  [{ paymentMethod: 'cash', items: [{ productId: 'a', productName: '<img src=x onerror=1>', quantity: 2, price: 60, vatRate: 21 }] }], []
);
const post = (body: unknown, signed = true) => POST(new NextRequest('https://uctarna.eu/api/send-email', { method: 'POST', body: JSON.stringify(body), headers: signed ? { authorization: 'Bearer x' } : {} }));

describe('/api/send-email', () => {
  beforeEach(() => { h.sent.length = 0; h.limited = false; h.access = null; });

  it('uzávěrku složí server a pošle ji jen na e-mail účtu', async () => {
    expect((await post({ report, actionName: 'Směna\r\nBcc: x', to: 'cizi@example.com' })).status).toBe(200);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].to).toBe('majitel@example.com');
    expect(h.sent[0].subject).not.toMatch(/[\r\n]/);
    expect(h.sent[0].html).toContain('Kavárna &lt;b&gt;U&lt;/b&gt;');
    expect(h.sent[0].html).not.toContain('<img src=x');
    expect(h.sent[0].text).toContain('120 Kč');
  });
  it('zaměstnanci bez reportsProfit vynechá zisk a náklady z e-mailové uzávěrky', async () => {
    h.access = { isOwner: false, permissions: { reportsView: true, reportsClose: true, reportsProfit: false } };
    expect((await post({ report, storeId: 's1', ownerUid: 'owner1' })).status).toBe(200);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].html).not.toContain('Zisk');
    expect(h.sent[0].text).not.toContain('Zisk');
    expect(h.sent[0].text).not.toContain('(zisk:');
    expect(h.sent[0].text).toContain('120 Kč');
  });
  it('cizí obsah, nepřihlášený a vyčerpaný limit neprojdou', async () => {
    expect((await post({ to: 'cizi@example.com', subject: 'x', html: '<p>spam</p>' })).status).toBe(400);
    expect((await post({ report }, false)).status).toBe(401);
    h.limited = true;
    expect((await post({ report })).status).toBe(429);
    expect(h.sent).toHaveLength(0);
  });
});
