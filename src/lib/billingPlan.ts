/**
 * Zvolený tarif předplatného Účtárny.
 * Ukládá se do localStorage pod klíčem `billingPlan` ('month' | 'year'),
 * aby si ho po registraci a ověření e-mailu převzal krok aktivace zkušebního období.
 */

export const BILLING_PLAN_STORAGE_KEY = 'billingPlan';
export const productionBilling = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'prodejni-system-uctarna' &&
  process.env.NEXT_PUBLIC_FIREBASE_EMULATORS !== '1';
export const billingPending = productionBilling && process.env.NEXT_PUBLIC_BILLING_MODE === 'pending';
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

export interface BillingState {
  status: string;
  until: number;
  canceling: boolean;
  yearly: boolean;
  used: boolean;
}

export function isBillingActive(state: BillingState | null | undefined, now = Date.now()): boolean {
  return Boolean(state && (state.status === 'trialing' || state.status === 'active') && state.until > now);
}

export function canChooseBillingPlan(state: BillingState | null | undefined): boolean {
  return !state || state.status === 'none' || state.status === 'canceled' || state.status === 'incomplete_expired';
}

export function isTrialEligible(state: BillingState | null | undefined): boolean {
  return canChooseBillingPlan(state) && !state?.used;
}

export interface BillingStatusSummary {
  badge: string;
  tone: 'trial' | 'active' | 'canceling' | 'warning';
  planLabel: string;
  detail: string;
  footnote: string;
}

export function formatBillingDate(timestampMs: number): string {
  return new Intl.DateTimeFormat('cs-CZ', {
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(new Date(timestampMs));
}

export function describeBillingState(state: BillingState, now = Date.now()): BillingStatusSummary {
  const plan = state.yearly ? BILLING_PLANS.year : BILLING_PLANS.month;
  const planLabel = `${plan.renewalPhrase} (neplátce DPH)`;
  const active = isBillingActive(state, now);

  if (active && state.status === 'trialing') {
    const untilText = formatBillingDate(state.until);
    if (state.canceling) {
      return {
        badge: 'Zkušební období zrušeno',
        tone: 'canceling',
        planLabel,
        detail: `Přístup k pokladně skončí ${untilText}.`,
        footnote: 'Předplatné se neobnoví a nic se vám nebude účtovat.',
      };
    }
    return {
      badge: `Zkušební období (${TRIAL_DAYS} dní zdarma)`,
      tone: 'trial',
      planLabel,
      detail: `První platba (${plan.renewalPhrase}) proběhne ${untilText}.`,
      footnote: 'Pokud předplatné zrušíte před tímto datem, nic neplatíte.',
    };
  }

  if (active && state.status === 'active') {
    const untilText = formatBillingDate(state.until);
    if (state.canceling) {
      return {
        badge: 'Předplatné zrušeno',
        tone: 'canceling',
        planLabel,
        detail: `Přístup k pokladně skončí ${untilText}.`,
        footnote: 'Další platba se už nestrhne. Do té doby můžete předplatné kdykoli obnovit.',
      };
    }
    return {
      badge: 'Aktivní předplatné',
      tone: 'active',
      planLabel,
      detail: `Další platba (${plan.renewalPhrase}) proběhne ${untilText}.`,
      footnote: 'Předplatné se automaticky obnovuje. Zrušit ho můžete kdykoli před datem další platby.',
    };
  }

  return {
    badge: 'Platba vyžaduje kontrolu',
    tone: 'warning',
    planLabel,
    detail: 'Opakovaná platba se nezdařila nebo čeká na dokončení. Zkontrolujte prosím platební kartu ve Stripe.',
    footnote: 'Přístup k nastavení předplatného a exportu dat zůstává zachován.',
  };
}
