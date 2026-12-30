import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BILLING_PLANS,
  BILLING_PLAN_STORAGE_KEY,
  DEFAULT_BILLING_PLAN,
  TRIAL_DAYS,
  parseBillingPlan,
  readSavedBillingPlan,
  resolveInitialBillingPlan,
  saveBillingPlan,
} from '@/lib/billingPlan';

function mockLocalStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
}

describe('billingPlan', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: mockLocalStorage() },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error restore node env without window
      delete globalThis.window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('drží správné ceny a zkušební dobu', () => {
    expect(TRIAL_DAYS).toBe(14);
    expect(BILLING_PLANS.month.priceCzk).toBe(249);
    expect(BILLING_PLANS.year.priceCzk).toBe(2490);
    expect(BILLING_PLANS.month.priceCzk * 12 - BILLING_PLANS.year.priceCzk).toBe(BILLING_PLANS.month.priceCzk * 2);
  });

  it('parsuje jen month nebo year', () => {
    expect(parseBillingPlan('month')).toBe('month');
    expect(parseBillingPlan('year')).toBe('year');
    expect(parseBillingPlan('weekly')).toBeNull();
    expect(parseBillingPlan('')).toBeNull();
    expect(parseBillingPlan(null)).toBeNull();
  });

  it('ukládá a čte localStorage pod klíčem billingPlan', () => {
    expect(readSavedBillingPlan()).toBeNull();
    saveBillingPlan('month');
    expect(window.localStorage.getItem(BILLING_PLAN_STORAGE_KEY)).toBe('month');
    expect(readSavedBillingPlan()).toBe('month');
    saveBillingPlan('year');
    expect(window.localStorage.getItem('billingPlan')).toBe('year');
    expect(readSavedBillingPlan()).toBe('year');
  });

  it('dává přednost URL parametru před localStorage a výchozí hodnotou', () => {
    expect(resolveInitialBillingPlan(null)).toBe(DEFAULT_BILLING_PLAN);
    saveBillingPlan('month');
    expect(resolveInitialBillingPlan(null)).toBe('month');
    expect(resolveInitialBillingPlan('year')).toBe('year');
    expect(resolveInitialBillingPlan('invalid')).toBe('month');
  });
});
