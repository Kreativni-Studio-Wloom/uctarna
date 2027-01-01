// Stripe CZ standard online card pricing, 2026-12-31.
// https://stripe.com/en-cz/pricing/local-payment-methods
export const cardRates = [
  { label: 'Standardní karta z EHP', bps: 150 },
  { label: 'Prémiová karta z EHP', bps: 280 },
  { label: 'Karta z Velké Británie', bps: 250 },
  { label: 'Ostatní zahraniční karty', bps: 315 },
] as const;
export const fixedFeeCents = 650;

export function estimateCardFee(totalCents: number, bps: number) {
  const fee = fixedFeeCents + Math.round((totalCents * bps) / 10000);
  return { fee, net: totalCents - fee };
}
