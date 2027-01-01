import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { cardRates, estimateCardFee, fixedFeeCents } from '@/lib/restaurant/guestFees';
import { formatCentsCzk as money, STRIPE_MIN_CZK_CENTS } from '@/lib/restaurant/guestTypes';

export function GuestFees() {
  const [amount, setAmount] = useState('500');
  const [index, setIndex] = useState(0);
  const rate = cardRates[index];
  const cents = Math.round(Number(amount.replace(',', '.')) * 100);
  const valid = /^\d{1,6}([.,]\d{0,2})?$/.test(amount) && cents >= STRIPE_MIN_CZK_CENTS;
  const { fee, net } = estimateCardFee(cents, rate.bps);
  const field =
    'mt-1.5 block h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-base dark:border-gray-600 dark:bg-gray-900';
  return (
    <section className="space-y-3 rounded-2xl border border-gray-200 p-4 text-sm dark:border-gray-700">
      <h3 className="text-base font-semibold">Kolik vám z platby zůstane?</h3>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <label className="font-medium">
          Platba v Kč
          <input
            className={field}
            id="qr-fee-amount"
            inputMode="decimal"
            value={amount}
            maxLength={9}
            aria-invalid={!valid}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label className="min-w-0 font-medium">
          Karta hosta
          <select className={field} value={index} onChange={(e) => setIndex(Number(e.target.value))}>
            {cardRates.map((card, i) => (
              <option key={card.bps} value={i}>
                {card.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div aria-live="polite" className="space-y-2 rounded-xl bg-gray-50 p-3 tabular-nums dark:bg-gray-800">
        {valid ? (
          <>
            <div className="flex justify-between gap-2">
              <span>
                Stripe · {(rate.bps / 100).toLocaleString('cs-CZ')} % + {money(fixedFeeCents)}
              </span>
              <span className="shrink-0">−{money(fee)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Provize Účtárny</span>
              <span>{money(0)}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-1 border-t border-gray-200 pt-2 text-base font-bold text-brand-800 dark:border-gray-700 dark:text-brand-200">
              <span>Zůstane vám přibližně</span>
              <span>{money(net)}</span>
            </div>
          </>
        ) : (
          <p>Zadejte částku od {money(STRIPE_MIN_CZK_CENTS)} s nejvýše dvěma desetinnými místy.</p>
        )}
      </div>
      <p>
        Stripe počítá poplatek z celé platby včetně spropitného. Když hosté účet rozdělí, pevnou část{' '}
        {money(fixedFeeCents)} zaplatíte za každou úspěšnou platbu zvlášť.
      </p>
      <p className="text-xs leading-relaxed text-gray-600 dark:text-gray-400">
        Odhad podle standardních sazeb pro Česko. EHP je Evropský hospodářský prostor a zahrnuje i Česko. Při
        převodu měny může Stripe přičíst 2 %. Přesnou částku podle vaší smlouvy najdete v detailu platby ve
        Stripe.{' '}
        <a
          href="https://stripe.com/en-cz/pricing/local-payment-methods"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
        >
          Ceník Stripe <ExternalLink size={12} />
        </a>
      </p>
    </section>
  );
}
