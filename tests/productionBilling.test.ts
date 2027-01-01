import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/firebase-admin', () => ({ adminDb: {} }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function production(mode: string) {
  vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'prodejni-system-uctarna');
  vi.stubEnv('NEXT_PUBLIC_BILLING_MODE', mode);
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('STRIPE_APP_URL', 'https://app.uctarna.eu');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_dummy');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_dummy');
  return import('@/lib/server/stripe');
}

it('keeps the register accessible while checkout is disabled', async () => {
  const api = await production('pending');
  expect(api.billingConfigured()).toBe(false);
  expect(api.stripe).toThrow();
  await expect((await import('@/lib/server/plan')).requirePlan('existing')).resolves.toBeUndefined();
});

it('rejects sandbox credentials and incorrect return URLs in production', async () => {
  const api = await production('live');
  expect(api.billingConfigured()).toBe(true);
  vi.stubEnv('STRIPE_APP_URL', 'https://uctarna-sandbox-7f29.vercel.app');
  expect(api.billingConfigured()).toBe(false);
  vi.stubEnv('STRIPE_APP_URL', 'https://app.uctarna.eu');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_dummy');
  expect(api.billingConfigured()).toBe(false);
  expect(api.stripe).toThrow();
});

it('matches a Dashboard subscription only to its verified customer and plan', async () => {
  const { matchesPlan, prices } = await production('live');
  const customer = { id: 'cus_a', metadata: { uid: 'a' } };
  const price = { id: prices.month, product: 'prod_VuEPBmwAxkdjTi', currency: 'czk',
    unit_amount: 24900, recurring: { interval: 'month', interval_count: 1 } };
  const sub = { customer, livemode: true, metadata: {}, items: { data: [{ price }] } } as unknown as import('stripe').default.Subscription;
  expect(matchesPlan(sub, 'a', 'cus_a')).toBe(true);
  expect(matchesPlan(sub, 'b', 'cus_a')).toBe(false);
  expect(matchesPlan(sub, 'a', 'cus_b')).toBe(false);
  expect(matchesPlan({ ...sub, metadata: { uid: 'b' } }, 'a', 'cus_a')).toBe(false);
  expect(matchesPlan({ ...sub, livemode: false }, 'a', 'cus_a')).toBe(false);
  price.id = 'custom';
  expect(matchesPlan(sub, 'a', 'cus_a')).toBe(true);
  price.unit_amount = 1;
  expect(matchesPlan(sub, 'a', 'cus_a')).toBe(false);
});
