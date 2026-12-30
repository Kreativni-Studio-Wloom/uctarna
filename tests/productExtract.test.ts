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
