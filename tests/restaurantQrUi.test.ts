import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { GuestAgreement } from '@/components/restaurant/GuestAgreement';
import { GuestFees } from '@/components/restaurant/GuestFees';
import { QR_TERMS } from '@/lib/restaurant/guestLegal';
import type { GuestSettingsAdminResponse } from '@/lib/restaurant/guestTypes';

const seller = {
  name: 'U Stolu', ico: '27082440', address: 'Praha 1', register: 'Rejstřík',
  email: 'test@example.com', phone: '+420 123 456 789',
};

it('QR shows the agreement before activation and never prechecks consent', () => {
  const data = { sellerDraft: seller, settings: {} } as GuestSettingsAdminResponse;
  const props = { data, busy: false, save: async () => {} };
  const draft = renderToStaticMarkup(createElement(GuestAgreement, props));
  expect(draft).toContain('href="/restaurace-podminky"');
  expect(draft).toContain('Uložit a potvrdit podmínky');
  expect(draft).toMatch(/<button[^>]*disabled/);
  expect(draft).not.toContain('checked=');
  data.settings.agreement = { seller, version: QR_TERMS, by: 'owner', at: '2026-12-31T12:00:00.000Z' };
  const signed = renderToStaticMarkup(createElement(GuestAgreement, props));
  expect(signed).toContain('Upravit údaje');
  expect(signed).not.toContain('type="checkbox"');
});

it('QR shows the fee, net amount and pricing link for a standard 500 CZK payment', () => {
  const html = renderToStaticMarkup(createElement(GuestFees)).replace(/\s+/gu, ' ');
  expect(html).toContain('−14 Kč');
  expect(html).toContain('486 Kč');
  expect(html).toContain('Provize Účtárny');
  expect(html).toContain('https://stripe.com/en-cz/pricing/local-payment-methods');
});
