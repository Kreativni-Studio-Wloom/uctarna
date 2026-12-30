import { expect, it, vi } from 'vitest';
import { requirePlan } from '@/lib/server/plan';
import { stripe } from '@/lib/server/stripe';
const data = vi.hoisted(() => vi.fn());
vi.mock('@/lib/firebase-admin', () => ({
  adminDb: { collection: () => ({ doc: () => ({ get: async () => ({ data }) }) }) },
}));
it.each(['canceled', 'past_due', 'incomplete', 'unpaid', 'paused', 'none'])(
  'blocks %s even with future date',
  async (status) => {
    data.mockReturnValue({ status, until: { toMillis: () => Date.now() + 60000 } });
    await expect(requirePlan('alice')).rejects.toMatchObject({ status: 402 });
  },
);
it.each(['active', 'trialing'])('checks expiration of %s', async (status) => {
  data.mockReturnValue({ status, until: { toMillis: () => Date.now() + 60000 } });
  await expect(requirePlan('alice')).resolves.toBeUndefined();
  data.mockReturnValue({ status, until: { toMillis: () => 1 } });
  await expect(requirePlan('alice')).rejects.toMatchObject({ status: 402 });
});
it('rejects live keys', () => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_invalid');
  try {
    expect(stripe).toThrow();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('odmítá neplatný podpis, změnu těla a ostrou událost', async () => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_dummy');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_dummy');
  try {
    const { POST } = await import('@/app/api/billing/webhook/route');
    const send = async (live: boolean, tamper: boolean) => {
      const payload = JSON.stringify({ type: 'ping', livemode: live, data: { object: {} } });
      const header = stripe().webhooks.generateTestHeaderString({ payload, secret: 'whsec_dummy' });
      return POST(
        new Request('https://example.com', {
          method: 'POST',
          headers: { 'stripe-signature': header },
          body: payload + (tamper ? ' ' : ''),
        }),
      );
    };
    expect((await send(false, false)).status).toBe(204);
    expect((await send(false, true)).status).toBe(400);
    expect((await send(true, false)).status).toBe(400);
  } finally {
    vi.unstubAllEnvs();
  }
});
