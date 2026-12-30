/**
 * Zvolený tarif předplatného Účtárny.
 * Ukládá se do localStorage pod klíčem `billingPlan` ('month' | 'year'),
 * aby si ho po registraci a ověření e-mailu převzal krok aktivace zkušebního období.
 */

export const BILLING_PLAN_STORAGE_KEY = 'billingPlan';
export const TRIAL_DAYS = 14;

export type BillingPlan = 'month' | 'year';

export const DEFAULT_BILLING_PLAN: BillingPlan = 'year';

export interface BillingPlanSpec {
  id: BillingPlan;
  label: string;
  priceCzk: number;
  priceFormatted: string;
  periodLabel: string;
  renewalPhrase: string;
  monthlyEquivalent?: string;
  savingsBadge?: string;
  savingsDetail: string;
}

export const BILLING_PLANS: Record<BillingPlan, BillingPlanSpec> = {
  month: {
    id: 'month',
    label: 'Měsíčně',
    priceCzk: 249,
    priceFormatted: '249 Kč',
    periodLabel: '/ měsíc',
    renewalPhrase: '249 Kč měsíčně',
    savingsDetail: 'Flexibilně po měsíci',
  },
  year: {
    id: 'year',
    label: 'Ročně',
    priceCzk: 2490,
    priceFormatted: '2 490 Kč',
    periodLabel: '/ rok',
    renewalPhrase: '2 490 Kč ročně',
    monthlyEquivalent: '207,50 Kč / měsíc',
    savingsBadge: 'Ušetříte 2 měsíce',
    savingsDetail: 'Ušetříte 498 Kč oproti měsíční platbě',
  },
};

export function parseBillingPlan(value: string | null | undefined): BillingPlan | null {
  if (value === 'month' || value === 'year') return value;
  return null;
}

export function readSavedBillingPlan(): BillingPlan | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseBillingPlan(window.localStorage.getItem(BILLING_PLAN_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveBillingPlan(plan: BillingPlan): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BILLING_PLAN_STORAGE_KEY, plan);
  } catch {
    // Soukromý režim nebo zakázané úložiště prohlížeče.
  }
}

/** Priorita: URL parametr (?plan=month|year) → uložený billingPlan → výchozí plán. */
export function resolveInitialBillingPlan(urlPlan?: string | null): BillingPlan {
  return parseBillingPlan(urlPlan) ?? readSavedBillingPlan() ?? DEFAULT_BILLING_PLAN;
}
