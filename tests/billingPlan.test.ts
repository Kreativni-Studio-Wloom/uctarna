import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BILLING_PLANS,
  BILLING_PLAN_STORAGE_KEY,
  DEFAULT_BILLING_PLAN,
  TRIAL_DAYS,
  canChooseBillingPlan,
  describeBillingState,
  isBillingActive,
  isTrialEligible,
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

  it('správně vyhodnocuje aktivitu, výběr tarifu a nárok na zkoušku', () => {
    const now = Date.UTC(2027, 0, 10, 12, 0, 0);
    const future = now + 7 * 86_400_000;
    const past = now - 60_000;

    expect(isBillingActive(null, now)).toBe(false);
    expect(canChooseBillingPlan(null)).toBe(true);
    expect(isTrialEligible(null)).toBe(true);

    expect(isBillingActive({ status: 'trialing', until: future, canceling: false, yearly: true, used: true }, now)).toBe(true);
    expect(isBillingActive({ status: 'active', until: future, canceling: false, yearly: false, used: true }, now)).toBe(true);
    expect(isBillingActive({ status: 'active', until: past, canceling: false, yearly: false, used: true }, now)).toBe(false);
    expect(isBillingActive({ status: 'past_due', until: future, canceling: false, yearly: false, used: true }, now)).toBe(false);

    expect(canChooseBillingPlan({ status: 'canceled', until: past, canceling: false, yearly: false, used: true })).toBe(true);
    expect(isTrialEligible({ status: 'canceled', until: past, canceling: false, yearly: false, used: true })).toBe(false);
    expect(canChooseBillingPlan({ status: 'past_due', until: past, canceling: false, yearly: false, used: true })).toBe(false);
  });

  it('popisuje české stavy zkušebního období, aktivního předplatného, zrušení i neúspěšné platby', () => {
    const now = Date.UTC(2027, 0, 10, 12, 0, 0);
    const future = now + 10 * 86_400_000;

    const trialing = describeBillingState(
      { status: 'trialing', until: future, canceling: false, yearly: true, used: true },
      now,
    );
    expect(trialing.tone).toBe('trial');
    expect(trialing.badge).toContain('14 dní zdarma');
    expect(trialing.planLabel).toContain('2 490 Kč ročně');
    expect(trialing.planLabel).toContain('neplátce DPH');
    expect(trialing.detail).toContain('První platba');
    expect(trialing.footnote).toContain('nic neplatíte');

    const canceledTrial = describeBillingState(
      { status: 'trialing', until: future, canceling: true, yearly: true, used: true },
      now,
    );
    expect(canceledTrial.tone).toBe('canceling');
    expect(canceledTrial.badge).toContain('Zkušební období zrušeno');
    expect(canceledTrial.footnote).toContain('nic se vám nebude účtovat');

    const active = describeBillingState(
      { status: 'active', until: future, canceling: false, yearly: false, used: true },
      now,
    );
    expect(active.tone).toBe('active');
    expect(active.planLabel).toContain('249 Kč měsíčně');
    expect(active.detail).toContain('Další platba');
    expect(active.footnote).toContain('automaticky obnovuje');

    const cancelingActive = describeBillingState(
      { status: 'active', until: future, canceling: true, yearly: false, used: true },
      now,
    );
    expect(cancelingActive.tone).toBe('canceling');
    expect(cancelingActive.badge).toContain('Předplatné zrušeno');
    expect(cancelingActive.footnote).toContain('Další platba se už nestrhne');

    const pastDue = describeBillingState(
      { status: 'past_due', until: future, canceling: false, yearly: false, used: true },
      now,
    );
    expect(pastDue.tone).toBe('warning');
    expect(pastDue.badge).toContain('Platba vyžaduje kontrolu');
    expect(pastDue.footnote).toContain('exportu dat');
  });
});
