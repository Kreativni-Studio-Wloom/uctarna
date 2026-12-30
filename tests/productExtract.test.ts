vi.mock('@/lib/server/plan', () => ({ requirePlan: vi.fn() }));
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/products/extract/route';
import { emptyRow } from '@/lib/productImport';

vi.mock('@/lib/firebase-admin', () => ({
  adminAuth: { verifyIdToken: async () => ({ uid: 'test' }), getUser: async () => ({ emailVerified: true, metadata: { creationTime: '2026-01-01' } }) },
}));
vi.mock('@/lib/loyalty/server/core', async () => ({
  HttpError: (await import('@/lib/eet/db')).HttpError,
  rateLimit: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('nepřijme anonymní přepis', async () => {
  expect((await POST(new Request('https://example.test', { method: 'POST' }))).status).toBe(401);
});

it.each(['image/jpeg', 'application/pdf'])(
  'přepis %s zachová nejisté položky z odpovědi AI',
  async (type) => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'dummy');
    const products = [{ ...emptyRow, name: 'Žervé', uncertain: true }];
    const mock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const input = { products, incomplete: false };
      return Response.json({
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: body.model,
        content: [{ type: 'text', text: JSON.stringify(input) }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 30, output_tokens: 40 },
      });
    });
    vi.stubGlobal('fetch', mock);
    const response = await POST(
      new Request('https://example.test', {
        method: 'POST',
        headers: { authorization: 'Bearer test', 'content-type': type },
        body: 'mock',
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ products, incomplete: false });
    expect(JSON.parse(String(mock.mock.calls[0][1].body)).messages[0].content[0].source.media_type).toBe(
      type,
    );
  },
);

it('bez AI přečte tištěný ceník a označí řádky ke kontrole', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', '');
  const { default: sharp } = await import('sharp');
  const photo = await sharp(Buffer.from(`<svg width="800" height="230" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="white"/>
    <g font-family="sans-serif" font-size="54">
      <text x="40" y="85">Espresso 49 Kč</text>
      <text x="40" y="175">Latte 65 Kč</text>
    </g></svg>`)).jpeg().toBuffer();
  const response = await POST(new Request('https://example.test', {
    method: 'POST',
    headers: { authorization: 'Bearer test', 'content-type': 'image/jpeg' },
    body: new Uint8Array(photo),
  }));
  expect(await response.json()).toMatchObject({ products: [
    { name: 'Espresso', price: '49 Kč', uncertain: true },
    { name: 'Latte', price: '65 Kč', uncertain: true },
  ] });
}, 15000);
