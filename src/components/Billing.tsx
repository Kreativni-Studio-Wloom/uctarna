'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { authHeaders } from '@/lib/authHeaders';
import { useAuth } from '@/contexts/AuthContext';
import { fetchMyMemberships } from '@/lib/employees/client';
import dynamic from 'next/dynamic';
import { resolveInitialBillingPlan, saveBillingPlan } from '@/lib/billingPlan';
const UserSettingsModal = dynamic(() =>
  import('./dashboard/UserSettingsModal').then((m) => m.UserSettingsModal),
);
const TermsGate = dynamic(() => import('./legal/TermsGate').then((m) => m.TermsGate));

const HasOwnPlanContext = createContext<boolean>(true);
export const useHasOwnPlan = () => useContext(HasOwnPlanContext);

type State = { status: string; until: number; canceling: boolean; yearly: boolean; used: boolean };
async function call(action: string) {
  const res = await fetch('/api/billing', {
    method: 'POST',
    headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  });
  if (!res.ok) throw Error();
  return res.json();
}
export function Billing({ children }: { children?: ReactNode }) {
  const { signOutUser } = useAuth();
  const [state, setState] = useState<State | null>();
  const [hasEmployeeAccess, setHasEmployeeAccess] = useState<boolean | null>(children ? null : false);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(false);
  const [error, setError] = useState(false);
  const [year, setYear] = useState(false);
  useEffect(() => {
    setYear(resolveInitialBillingPlan(new URLSearchParams(location.search).get('plan')) === 'year');
    let mounted = true;
    function refresh() {
      call('status')
        .then((r) => {
          if (mounted) {
            setState(r.state);
            setError(false);
          }
        })
        .catch(() => {
          if (mounted) setError(true);
        });
      if (children) {
        fetchMyMemberships()
          .then((r) => {
            if (mounted) setHasEmployeeAccess(r.memberships.length > 0);
          })
          .catch(() => {
            if (mounted) setHasEmployeeAccess(false);
          });
      }
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      mounted = false;
      window.removeEventListener('focus', refresh);
    };
  }, [children]);
  async function go(action: string) {
    setBusy(true);
    setError(false);
    try {
      location.assign((await call(action)).url);
    } catch {
      setError(true);
      setBusy(false);
    }
  }
  const active = Boolean(state && ['trialing', 'active'].includes(state.status) && state.until > Date.now());
  if (children && active)
    return <HasOwnPlanContext.Provider value={true}>{children}</HasOwnPlanContext.Provider>;
  if (children && hasEmployeeAccess)
    return <HasOwnPlanContext.Provider value={false}>{children}</HasOwnPlanContext.Provider>;
  const choose = !state || ['none', 'canceled', 'incomplete_expired'].includes(state.status);
  const trial = choose && !state?.used;
  const price = year ? '2 490 Kč ročně' : '249 Kč měsíčně';
  return (
    <div className={children ? 'min-h-dvh grid place-items-center bg-slate-50 dark:bg-gray-950 p-4' : ''}>
      <section
        className={
          'w-full max-w-lg space-y-5 ' +
          (children ? 'rounded-3xl bg-white dark:bg-gray-900 p-6 sm:p-9 shadow-sm' : '')
        }
      >
        {state !== undefined && (!children || hasEmployeeAccess !== null) && (
          <>
            <p className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">Testovací prostředí · Použijte jen testovací kartu Stripe. Skutečné peníze se nestrhnou.</p>
            <h2 className="text-2xl font-bold tracking-tight">
              {trial ? '14 dní zdarma s Účtárnou' : 'Předplatné Účtárny'}
            </h2>
            {choose ? (
              <>
                <p>Pokladna, přehledy, AI chat i věrnostní karty v jednom tarifu.</p>
                <div className="grid grid-cols-2 gap-3">
                  {[false, true].map((y) => (
                    <button
                      type="button"
                      key={String(y)}
                      aria-pressed={year === y}
                      onClick={() => {
                        setYear(y);
                        saveBillingPlan(y ? 'year' : 'month');
                      }}
                      className={
                        'rounded-2xl border-2 p-4 text-left ' +
                        (year === y ? 'border-brand-600 bg-brand-50 text-brand-900' : 'border-gray-200')
                      }
                    >
                      {y ? 'Ročně' : 'Měsíčně'}
                      <strong className="block text-xl">{y ? '2 490' : '249'} Kč</strong>
                      <small>{y ? '2 měsíce zdarma · ušetříte 498 Kč' : 'Platba každý měsíc'}</small>
                    </button>
                  ))}
                </div>
                <p className="text-sm leading-6">
                  {trial
                    ? 'Dnes 0 Kč. Vyžadujeme kartu. Po 14 dnech se automaticky strhne '
                    : 'Dnes zaplatíte '}
                  {price}. Předplatné se automaticky obnovuje. Zrušit ho můžete kdykoli v nastavení účtu
                  {trial ? ', před koncem zkoušky bez platby' : ''}.
                </p>
                <button
                  disabled={busy}
                  onClick={() => go(year ? 'year' : 'month')}
                  className="w-full rounded-xl bg-brand-600 p-3 font-semibold text-white"
                >
                  {trial ? 'Pokračovat ke zkoušce zdarma' : 'Pokračovat k platbě'}
                </button>
              </>
            ) : (
              <p>
                {state?.yearly ? '2 490 Kč ročně' : '249 Kč měsíčně'} ·{' '}
                {active
                  ? (state.canceling
                      ? 'Přístup skončí'
                      : state.status === 'trialing'
                        ? 'První platba'
                        : 'Další platba') +
                    ' ' +
                    new Date(state.until).toLocaleString('cs-CZ')
                  : 'Zkontrolujte platbu ve Stripe.'}
              </p>
            )}
            {state && (
              <button disabled={busy} className="font-semibold underline" onClick={() => go('portal')}>
                Správa plateb, faktur a zrušení
              </button>
            )}
          </>
        )}
        {error ? (
          <p role="alert">
            Stripe se nepodařilo kontaktovat.{' '}
            <button className="underline" onClick={() => location.reload()}>
              Zkusit znovu
            </button>
          </p>
        ) : (
          (state === undefined || (children && hasEmployeeAccess === null)) && <p>Ověřujeme předplatné…</p>
        )}
        {children && (
          <div className="flex justify-between text-sm">
            <button onClick={() => setSettings(true)}>Nastavení účtu</button>
            <button onClick={signOutUser}>Odhlásit se</button>
          </div>
        )}
      </section>
      {state !== undefined && choose && (!children || hasEmployeeAccess === false) && <TermsGate />}
      {settings && <UserSettingsModal onClose={() => setSettings(false)} />}
    </div>
  );
}
