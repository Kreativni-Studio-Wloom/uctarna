'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { authHeaders } from '@/lib/authHeaders';
import { useAuth } from '@/contexts/AuthContext';
import { fetchMyMemberships } from '@/lib/employees/client';
import dynamic from 'next/dynamic';
import {
  BILLING_PLANS, billingPending, productionBilling,
  DEFAULT_BILLING_PLAN,
  TRIAL_DAYS,
  canChooseBillingPlan,
  describeBillingState,
  isBillingActive,
  isTrialEligible,
  resolveInitialBillingPlan,
  saveBillingPlan,
  type BillingPlan,
  type BillingState,
} from '@/lib/billingPlan';

const UserSettingsModal = dynamic(() =>
  import('./dashboard/UserSettingsModal').then((m) => m.UserSettingsModal),
);
const TermsGate = dynamic(() => import('./legal/TermsGate').then((m) => m.TermsGate));

const HasOwnPlanContext = createContext<boolean>(true);
export const useHasOwnPlan = () => useContext(HasOwnPlanContext);

class BillingCallError extends Error {
  constructor(
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(code || `HTTP ${status}`);
  }
}

async function call(action: string) {
  const res = await fetch('/api/billing', {
    method: 'POST',
    headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    state?: BillingState | null;
    url?: string;
    error?: string;
  };
  if (!res.ok) throw new BillingCallError(res.status, data.error);
  return data;
}

function billingErrorMessage(err: unknown): string {
  if (err instanceof BillingCallError) {
    if (err.status === 409) {
      return 'Objednávka už existuje. Pokud se předplatné nezobrazí, obnovte stránku nebo kontaktujte podporu. Novou objednávku nevytvářejte.';
    }
    if (err.status === 403 && err.code === 'terms_required') {
      return 'Před spuštěním předplatného je potřeba odsouhlasit aktuální Podmínky užívání.';
    }
    if (err.status === 503 && err.code === 'billing_unavailable') {
      return 'Platební brána je v tomto prostředí dočasně nedostupná.';
    }
  }
  return 'Stripe se nepodařilo kontaktovat. Zkuste to prosím znovu.';
}

const PLAN_ORDER: BillingPlan[] = ['year', 'month'];

const TONE_BADGE_CLASSES = {
  trial: 'bg-brand-100 text-brand-800 dark:bg-brand-900/40 dark:text-brand-200',
  active: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  canceling: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
  warning: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
} as const;

export function Billing({ children }: { children?: ReactNode }) {
  if (billingPending) return children ? <>{children}</> : (
    <section className="space-y-3">
      <h2 className="font-bold">Předplatné Účtárny</h2>
      <p>Pokladnu teď můžete používat bez karty. Nic vám neúčtujeme.</p>
      <p>Po spuštění plateb si budete moci vybrat 249 Kč měsíčně nebo 2 490 Kč ročně. Předplatné začne až po vaší objednávce.</p>
    </section>
  );
  return <Subscription>{children}</Subscription>;
}

function Subscription({ children }: { children?: ReactNode }) {
  const { signOutUser } = useAuth();
  const [state, setState] = useState<BillingState | null | undefined>(undefined);
  const [hasEmployeeAccess, setHasEmployeeAccess] = useState<boolean | null>(children ? null : false);
  const [, setExpiredAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [returningFromCheckout, setReturningFromCheckout] = useState(false);
  const [plan, setPlan] = useState<BillingPlan>(DEFAULT_BILLING_PLAN);

  const refresh = useCallback(() => {
    let activeCall = true;
    call('status')
      .then((r) => {
        if (!activeCall) return;
        setState(r.state ?? null);
        setError(null);
      })
      .catch((err) => {
        if (!activeCall) return;
        setError(billingErrorMessage(err));
      });
    if (children) {
      fetchMyMemberships()
        .then((r) => {
          if (activeCall) setHasEmployeeAccess(r.memberships.length > 0);
        })
        .catch(() => {
          if (activeCall) setHasEmployeeAccess(false);
        });
    }
    return () => {
      activeCall = false;
    };
  }, [children]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    setPlan(resolveInitialBillingPlan(params.get('plan')));
    if (params.get('billing') === 'success') {
      setReturningFromCheckout(true);
    }
    const cancelInitial = refresh();
    const onFocus = () => {
      refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelInitial();
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  // Recheck the plan at the end of the prepaid period, even in a tab left open.
  useEffect(() => {
    if (!state || !isBillingActive(state)) return;
    let timer: ReturnType<typeof setTimeout>;
    let cancel: (() => void) | undefined;
    const schedule = () => {
      const remaining = state.until - Date.now();
      if (remaining > 0) {
        timer = setTimeout(schedule, Math.min(remaining, 2_000_000_000));
      } else {
        setExpiredAt(state.until);
        cancel = refresh();
      }
    };
    schedule();
    return () => {
      clearTimeout(timer);
      cancel?.();
    };
  }, [state, refresh]);

  const active = isBillingActive(state);

  useEffect(() => {
    if (!children || !active || !returningFromCheckout) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('billing')) {
      url.searchParams.delete('billing');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
    setReturningFromCheckout(false);
  }, [children, active, returningFromCheckout]);

  function selectPlan(next: BillingPlan) {
    setPlan(next);
    saveBillingPlan(next);
  }

  async function go(action: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await call(action);
      if (!res.url) throw new Error('missing_url');
      location.assign(res.url);
    } catch (err) {
      if (err instanceof BillingCallError && err.status === 409) {
        const latest = await call('status').catch(() => null);
        if (latest?.state && !canChooseBillingPlan(latest.state)) {
          setState(latest.state);
          setBusy(false);
          return;
        }
      }
      setError(billingErrorMessage(err));
      setBusy(false);
    }
  }

  if (children && active)
    return <HasOwnPlanContext.Provider value={true}>{children}</HasOwnPlanContext.Provider>;
  if (children && hasEmployeeAccess)
    return <HasOwnPlanContext.Provider value={false}>{children}</HasOwnPlanContext.Provider>;

  const choose = canChooseBillingPlan(state);
  const trial = isTrialEligible(state);
  const activePlan = BILLING_PLANS[plan];
  const summary = !choose && state ? describeBillingState(state) : null;
  const ready = state !== undefined && (!children || hasEmployeeAccess !== null);

  return (
    <div className={children ? 'min-h-dvh grid place-items-center bg-slate-50 dark:bg-gray-950 p-4' : ''}>
      <section
        className={
          'w-full max-w-lg space-y-5 ' +
          (children
            ? 'rounded-3xl bg-white dark:bg-gray-900 p-6 sm:p-9 shadow-sm border border-gray-200/80 dark:border-gray-800'
            : '')
        }
      >
        {ready && (
          <>
            {children && trial && (
              <span className="inline-flex items-center rounded-full bg-brand-50 dark:bg-brand-900/30 px-3 py-1 text-xs font-semibold text-brand-700 dark:text-brand-300">
                Krok 3 z 3 · Výběr předplatného
              </span>
            )}
            {!productionBilling && <p className="rounded-xl bg-amber-100 dark:bg-amber-900/30 p-3 text-sm text-amber-950 dark:text-amber-200">
              Testovací prostředí · Použijte jen testovací kartu Stripe. Skutečné peníze se nestrhnou.
            </p>}
            <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
              {trial ? `${TRIAL_DAYS} dní zdarma s Účtárnou` : 'Předplatné Účtárny'}
            </h2>
            {choose ? (
              <>
                <p className="text-sm leading-6 text-gray-600 dark:text-gray-300">
                  V obou případech máte všechny funkce. Při roční platbě získáte 12 měsíců za cenu 10.
                </p>
                {!trial && state?.used && (
                  <p className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 p-3 text-sm text-gray-700 dark:text-gray-300">
                    {TRIAL_DAYS}denní zkušební období už bylo u tohoto účtu využito. Předplatné se aktivuje ihned po
                    zaplacení.
                  </p>
                )}
                <div
                  role="radiogroup"
                  aria-label="Volba tarifu předplatného"
                  className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                >
                  {PLAN_ORDER.map((planId) => {
                    const spec = BILLING_PLANS[planId];
                    const selected = plan === planId;
                    return (
                      <button
                        type="button"
                        role="radio"
                        key={planId}
                        aria-checked={selected}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => selectPlan(planId)}
                        onKeyDown={(e) => {
                          if (
                            e.key === 'ArrowRight' ||
                            e.key === 'ArrowDown' ||
                            e.key === 'ArrowLeft' ||
                            e.key === 'ArrowUp'
                          ) {
                            e.preventDefault();
                            selectPlan(planId === 'year' ? 'month' : 'year');
                          }
                        }}
                        className={
                          'rounded-2xl border-2 p-4 text-left transition-colors ' +
                          (selected
                            ? 'border-brand-600 bg-brand-50 text-brand-950 dark:bg-brand-900/30 dark:text-white'
                            : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 text-gray-900 dark:text-gray-100')
                        }
                      >
                        <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                          <span>{spec.label}</span>
                          {spec.savingsBadge && (
                            <span className="rounded-full bg-amber-300 px-2 py-0.5 text-[11px] font-bold text-gray-950">
                              {spec.savingsBadge}
                            </span>
                          )}
                        </span>
                        <strong className="mt-1.5 block text-xl font-bold">
                          {spec.priceFormatted}{' '}
                          <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                            {spec.periodLabel}
                          </span>
                        </strong>
                        <small className="mt-1 block text-xs text-gray-600 dark:text-gray-400">
                          {spec.monthlyEquivalent
                            ? `${spec.monthlyEquivalent} · ušetříte 498 Kč`
                            : spec.savingsDetail}
                        </small>
                      </button>
                    );
                  })}
                </div>
                <p className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-800/50 p-3.5 text-sm leading-6 text-gray-700 dark:text-gray-300">
                  {trial
                    ? `Dnes platíte 0 Kč. Pro spuštění ${TRIAL_DAYS}denního zkušebního období zadáte platební kartu. Po ${TRIAL_DAYS} dnech se předplatné automaticky obnovuje za `
                    : 'Dnes zaplatíte '}
                  <strong className="text-gray-900 dark:text-white">{activePlan.renewalPhrase}</strong> (neplátce DPH,
                  cena je konečná).{' '}
                  {!trial && 'Předplatné se automaticky obnovuje. '}
                  Zrušit ho můžete kdykoli v Nastavení účtu → Předplatné
                  {trial ? ' — při zrušení před koncem zkoušky nic neplatíte' : ' před datem další platby'}.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => go(plan)}
                  className="w-full rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 p-3.5 font-semibold text-white transition-colors"
                >
                  {busy
                    ? 'Přesměrovávám do Stripe…'
                    : trial
                      ? 'Pokračovat ke zkoušce zdarma'
                      : 'Pokračovat k platbě'}
                </button>
              </>
            ) : (
              summary && (
                <div className="space-y-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-800/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${TONE_BADGE_CLASSES[summary.tone]}`}
                    >
                      {summary.badge}
                    </span>
                    <span className="text-sm font-semibold text-gray-900 dark:text-white">{summary.planLabel}</span>
                  </div>
                  <p className="text-sm leading-6 text-gray-800 dark:text-gray-200">{summary.detail}</p>
                  <p className="text-xs leading-5 text-gray-600 dark:text-gray-400">{summary.footnote}</p>
                </div>
              )
            )}
            {state && (
              <button
                type="button"
                disabled={busy}
                onClick={() => go('portal')}
                className="w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-gray-800 dark:text-gray-100 transition-colors"
              >
                {busy
                  ? 'Otevírám zákaznický portál…'
                  : choose
                    ? 'Správa plateb a faktur ve Stripe'
                    : 'Správa plateb, faktur a zrušení'}
              </button>
            )}
          </>
        )}
        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-3.5 text-sm text-red-800 dark:text-red-300"
          >
            {error}{' '}
            <button type="button" className="font-semibold underline" onClick={() => refresh()}>
              Zkusit znovu
            </button>
          </div>
        ) : (
          !ready && (
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {returningFromCheckout ? 'Dokončujeme aktivaci předplatného…' : 'Ověřujeme předplatné…'}
            </p>
          )
        )}
        {children && (
          <div className="flex justify-between border-t border-gray-200 dark:border-gray-800 pt-4 text-sm text-gray-600 dark:text-gray-400">
            <button type="button" className="hover:text-gray-900 dark:hover:text-white underline underline-offset-2" onClick={() => setSettings(true)}>
              Nastavení účtu
            </button>
            <button type="button" className="hover:text-gray-900 dark:hover:text-white underline underline-offset-2" onClick={signOutUser}>
              Odhlásit se
            </button>
          </div>
        )}
      </section>
      {state !== undefined && choose && (!children || hasEmployeeAccess === false) && <TermsGate />}
      {settings && <UserSettingsModal onClose={() => setSettings(false)} />}
    </div>
  );
}
