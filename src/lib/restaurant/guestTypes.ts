import type { QrAgreement, Seller } from './guestLegal';
import type { Line, Room } from './model';

/** Max serializovaná velikost dokumentu `restaurant/live` (bezpečně pod limitem Firestore 1 MiB). */
export const GUEST_MAX_STATE_BYTES = 650000;

/** Formát zámku účtu při online platbě: alfanumerický řetězec 6–40 znaků (odpovídá `documentId` v EET). */
export const GUEST_LOCK_RE = /^[A-Za-z0-9]{6,40}$/;

/** Minimální částka Stripe Checkout v CZK (15 Kč = 1 500 haléřů). */
export const STRIPE_MIN_CZK_CENTS = 1500;

export const DEFAULT_TOKEN_EXPIRY_DAYS = 30;
export const MIN_TOKEN_EXPIRY_DAYS = 1;
export const MAX_TOKEN_EXPIRY_DAYS = 365;

export const DEFAULT_MAX_ORDER_ITEMS = 30;
export const DEFAULT_MAX_ORDER_AMOUNT_CZK = 15000;

export interface GuestStripeSettings {
  accountId: string | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  onboardingComplete: boolean;
  requirementsCurrentlyDue: string[];
  email: string | null;
  updatedAt: string | null;
}

export function stripeReady(stripe: GuestStripeSettings) {
  return !!stripe.accountId && stripe.chargesEnabled && stripe.detailsSubmitted && stripe.payoutsEnabled;
}

export interface GuestSettingsDoc {
  agreement?: QrAgreement;
  /** Opt-in: výchozí vždy false. */
  enabled: boolean;
  /** Online platby hostů přes Stripe Connect: výchozí vždy false. */
  paymentOnly: boolean;
  onlinePaymentEnabled: boolean;
  /** Explicitní seznam povolených hlavních produktů pro QR menu. */
  allowedProductIds: string[];
  /** Explicitní seznam povolených doplňků (extras) pro QR menu. */
  allowedExtraIds: string[];
  /** Dočasně vyprodané položky (zůstávají v allowlistu, ale nejdou objednat). */
  unavailableProductIds: string[];
  /** Krátké uvítání hostům v QR menu. */
  welcomeMessage: string;
  /** Maximální počet položek v jedné hostovské objednávce. */
  maxOrderItems: number;
  /** Maximální částka jedné hostovské objednávky v Kč. */
  maxOrderAmountCzk: number;
  /** Stav napojení na Stripe Connect. */
  stripe: GuestStripeSettings;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface GuestTokenDoc {
  tokenHash: string;
  /** Server-only pro opakovaný tisk QR karet oprávněnou obsluhou (kolekce je klientům nepřístupná). */
  token: string;
  tokenPrefix: string;
  ownerUid: string;
  storeId: string;
  storeKey: string;
  tableId: string;
  tableName: string;
  roomId: string;
  roomName: string;
  createdAt: string;
  createdBy: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface GuestTokenSummary {
  tokenHash: string;
  token: string;
  tokenPrefix: string;
  tableId: string;
  tableName: string;
  roomId: string;
  roomName: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  active: boolean;
  expired: boolean;
}

export interface GuestCatalogProductAdmin {
  id: string;
  name: string;
  price: number;
  category: string;
  isExtra: boolean;
  station: 'bar' | 'kitchen';
  activeInCatalog: boolean;
}

export interface GuestSettingsAdminResponse {
  sellerDraft: Seller;
  menuOrigin: string | null;
  settings: GuestSettingsDoc;
  stripeConfigured: boolean;
  stripeSandboxMode: boolean;
  eetEnabled: boolean;
  eetProblem: string | null;
  tipsAreBusinessIncome: boolean;
  stripeWebhookConfigured: boolean;
  storeName: string;
  storeType: string;
  rooms: Room[];
  barProductIds: string[];
  products: GuestCatalogProductAdmin[];
  tokens: GuestTokenSummary[];
  isOwner: boolean;
}

export interface GuestMenuItem {
  info?: string;
  allergens?: number[];
  groups?: import('./menu').OptionGroup[];
  id: string;
  name: string;
  price: number;
  category: string;
  isExtra: boolean;
  available: boolean;
  station: 'bar' | 'kitchen';
}

export interface TableBill {
  id: string;
  revision: number;
  busy: boolean;
  amountCents: number;
  items: { id: string; name: string; extras: string[]; amountCents: number }[];
}

export type PaymentShare = { billId: string; revision: number; selected?: string[]; amountCents?: number };
export const tipOptions = [0, 10, 15, 20] as const;
export const tipFor = (base: number, percent: number) => Math.round((base * percent) / 100);

export interface GuestMenuResponse {
  seller?: Seller;
  storeName: string;
  tableId: string;
  tableName: string;
  roomName: string;
  welcomeMessage: string;
  bills: TableBill[];
  onlinePaymentAvailable: boolean;
  stripeSandboxMode: boolean;
  maxOrderItems: number;
  maxOrderAmountCzk: number;
  paymentOnly: boolean;
  tokenExpiresAt: string | null;
  items: GuestMenuItem[];
  extras: GuestMenuItem[];
}

export type GuestOrderLifecycleStatus =
  'pending' | 'approved' | 'checkout_pending' | 'paid' | 'cancelled' | 'rejected' | 'closed_at_pos';

export interface GuestOrderLinePublic {
  itemId: string;
  parentItemId: string | null;
  productId: string;
  productName: string;
  price: number;
  quantity: number;
  station: 'bar' | 'kitchen';
  status: Line['status'];
  note: string;
  at: number;
  changed: number;
}

export interface GuestOrderPublicView {
  kind?: 'prepay' | 'table';
  tipCents?: number;
  orderId: string;
  storeName: string;
  tableId: string;
  tableName: string;
  roomName: string;
  status: GuestOrderLifecycleStatus;
  statusLabel: string;
  waiterAssigned: boolean;
  guests: number;
  createdAt: string;
  approvedAt: string | null;
  paidAt: string | null;
  amountCents: number;
  lines: GuestOrderLinePublic[];
  canPay: boolean;
  payBlockedReason: string | null;
  activeCheckoutUrl: string | null;
  stripeSandboxMode: boolean;
}

export interface GuestOrderItemSnapshot {
  itemId: string;
  parentItemId: string | null;
  productId: string;
  productName: string;
  price: number;
  quantity: number;
  station: 'bar' | 'kitchen';
  note: string;
}

export interface GuestOrderDoc {
  checkoutEet?: import('@/lib/eet/flags').ResolvedEetSettings | null;
  kind?: 'prepay' | 'table';
  share?: PaymentShare;
  draftLines?: Line[];
  tipCents?: number;
  settingsVersion?: string | null;
  orderId: string;
  ownerUid: string;
  storeId: string;
  storeKey: string;
  storeName: string;
  billId: string;
  tableId: string;
  tableName: string;
  roomName: string;
  tokenHash: string;
  secretHash: string;
  guests: number;
  status: GuestOrderLifecycleStatus;
  amountCents: number;
  currency: 'czk';
  itemsSnapshot: GuestOrderItemSnapshot[];
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  paidAt: string | null;
  settledAt: string | null;
  stripeAccountId: string | null;
  stripeSessionId: string | null;
  stripeCheckoutUrl: string | null;
  stripeLock: string | null;
  stripePaymentIntentId: string | null;
  lockedAt: string | null;
  lastReleaseReason: string | null;
}

export interface GuestOrderInputItem {
  productId: string;
  quantity: number;
  note?: string;
  extras?: Array<{ productId: string; quantity?: number }>;
}

export function formatCzk(amountCzk: number): string {
  return new Intl.NumberFormat('cs-CZ', {
    style: 'currency',
    currency: 'CZK',
    minimumFractionDigits: Number.isInteger(amountCzk) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amountCzk);
}

export function formatCentsCzk(amountCents: number): string {
  return formatCzk(amountCents / 100);
}

export function lineStatusLabelCs(status: Line['status']): string {
  switch (status) {
    case 'pending':
      return 'Čeká na potvrzení';
    case 'sent':
      return 'Odesláno';
    case 'preparing':
      return 'Připravuje se';
    case 'ready':
      return 'Připraveno';
    case 'served':
      return 'Podáno';
  }
}

export function orderStatusLabelCs(status: GuestOrderLifecycleStatus): string {
  switch (status) {
    case 'pending':
      return 'Čeká na potvrzení obsluhou';
    case 'approved':
      return 'Objednávka přijata';
    case 'checkout_pending':
      return 'Probíhá online platba';
    case 'paid':
      return 'Zaplaceno online';
    case 'cancelled':
      return 'Platba byla zrušena';
    case 'rejected':
      return 'Objednávka nebyla přijata';
    case 'closed_at_pos':
      return 'Objednávka uzavřena obsluhou';
  }
}
