import { expect, it } from 'vitest';
import { loyaltyReturn, type ReturnBasis } from '@/lib/loyalty/returns';

const basis: ReturnBasis = {
  unit: 'points',
  earned: 10,
  spent: 15,
  welcomeAmount: 5,
  terms: { eligible: [0], minimum: 6000, perCzk: 10, multiplier: 1, perReceipt: false, gross: [10000, 2000] },
  discounts: [{ kind: 'reward', cost: 15, lines: [{ index: 1, amount: 20 }] }],
};
const lines = [
  { name: 'Káva', quantity: 2, value: 10000, used: 0 },
  { name: 'Odměna', quantity: 1, value: 0, used: 0 },
];

it('při vrácení odměny zdarma obnoví utracené body a ponechá body za kávu', () => {
  expect(loyaltyReturn(basis, lines, [0, 1])).toMatchObject({ earned: 0, spent: 15, bonus: 0 });
});
it('hlídá minimum pro získání bodů a vrací bonus až s posledním kusem', () => {
  expect(loyaltyReturn(basis, lines, [1, 0])).toMatchObject({ earned: 10, spent: 0, bonus: 0 });
  expect(loyaltyReturn(basis, [{ ...lines[0], used: 1 }, lines[1]], [1, 1])).toMatchObject({
    earned: 0,
    spent: 15,
    bonus: 5,
  });
});
it('u staršího nákupu se zaokrouhlení jednotlivých vratek vyrovná', () => {
  const old = { ...basis, terms: undefined, earned: 9 };
  expect(loyaltyReturn(old, lines, [1, 0]).earned).toBe(5);
  expect(loyaltyReturn(old, [{ ...lines[0], used: 1 }, lines[1]], [1, 1]).earned).toBe(4);
});
