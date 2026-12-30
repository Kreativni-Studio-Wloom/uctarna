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
