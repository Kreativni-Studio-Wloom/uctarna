import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), list: vi.fn() }));
vi.mock('stripe', () => ({
  default: class {
    subscriptions = { list: h.list };
  },
}));
vi.mock('@/lib/firebase-admin', () => ({
  adminDb: {
    collection: () => ({ doc: () => ({}) }),
    runTransaction: (fn: (tx: unknown) => unknown) => fn(h),
  },
}));
import { prices, sync } from '@/lib/server/stripe';
const sub = {
  customer: 'cus_1',
  metadata: { uid: 'merchant' },
  status: 'trialing',
  livemode: false,
  trial_start: 1,
  trial_end: 100,
  items: { data: [{ price: { id: prices.year, recurring: { interval: 'year' } }, current_period_end: 200 }] },
};
beforeEach(() => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_dummy');
  h.get.mockResolvedValue({ data: () => ({ customer: 'cus_1' }) });
});
it('limits access to the trial and earlier cancellation date', async () => {
  h.list.mockResolvedValueOnce({ data: [sub] }).mockResolvedValueOnce({ data: [{ ...sub, cancel_at: 80 }] });
  expect(await sync('merchant')).toMatchObject({ until: 100000, yearly: true, used: true });
  expect(await sync('merchant')).toMatchObject({ until: 80000, canceling: true });
});
it('ignores live subscriptions, wrong accounts and other prices', async () => {
  h.list.mockResolvedValue({
    data: [
      { ...sub, livemode: true },
      { ...sub, customer: 'cus_other' },
      { ...sub, metadata: { uid: 'other' } },
      { ...sub, items: { data: [{ price: { id: 'price_other' } }] } },
    ],
  });
  expect(await sync('merchant')).toMatchObject({ status: 'none', until: 0 });
});
it('never restores trial eligibility after cancellation', async () => {
  h.get.mockResolvedValue({ data: () => ({ customer: 'cus_1', used: true }) });
  h.list.mockResolvedValue({ data: [] });
  expect(await sync('merchant')).toMatchObject({ status: 'none', used: true });
});
