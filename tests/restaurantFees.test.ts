import { expect, it } from 'vitest';
import { cardRates, estimateCardFee } from '@/lib/restaurant/guestFees';

it('computes CZK processing charges per payment, including tips and rounding to haléře', () => {
  expect(cardRates.map((rate) => estimateCardFee(50000, rate.bps).fee)).toEqual([1400, 2050, 1900, 2225]);
  expect(estimateCardFee(50000, 150).net).toBe(48600);
  expect(estimateCardFee(25000, 150).net * 2).toBe(47950);
  expect(estimateCardFee(26950, 150)).toEqual({ fee: 1054, net: 25896 });
});
