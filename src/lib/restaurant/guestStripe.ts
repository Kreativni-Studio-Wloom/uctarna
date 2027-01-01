import 'server-only';
import Stripe from 'stripe';
import { CHECKOUT_TTL_SEC } from './guestEet';
import {
  connectLive,
  getStripeConnectKey,
  connectWebhookSecret,
  isStripeConnectConfigured,
  isStripeConnectWebhookConfigured,
} from './guestConnect';
import type { Firestore } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { HttpError, compact } from '@/lib/eet/db';
import { cents, type Line } from './model';
import { settleOnline as defaultSettleOnline } from './payment';
import {
  stripeReady,
  STRIPE_MIN_CZK_CENTS,
  type GuestOrderDoc,
  type GuestStripeSettings,
} from './guestTypes';
import { getGuestSettings, guestPaths, sha256Hex, storeKeyOf } from './guestStore';
import { loadVerifiedGuestOrder, lockBillForCheckout, releaseBillLock } from './guestOrder';

export type SettleOnlineFn = (
  ownerUid: string,
  storeId: string,
  billId: string,
  lock: string,
  amountCents: number,
  orderId?: string,
  tipCents?: number,
  paidAt?: Date,
) => Promise<void>;

export function createStripeConnectClient(): Stripe {
  const key = getStripeConnectKey();
  if (!key) {
    throw new HttpError(503, 'stripe_connect_unconfigured', 'Propojení se Stripe zatím není k dispozici.');
  }
  return new Stripe(key, {
    timeout: 10_000,
    maxNetworkRetries: 1,
  });
}

function assertConnectMode(livemode: boolean | undefined, context: string): void {
  if (livemode !== connectLive()) {
    throw new HttpError(400, 'stripe_mode_mismatch', `Nesouhlasí režim Stripe (${context}).`);
  }
}

async function stripeStatusFromAccount(
  client: Stripe,
  accountId: string,
  nowIso: string,
): Promise<GuestStripeSettings> {
  const account = await client.v2.core.accounts.retrieve(accountId, {
    include: ['configuration.merchant', 'requirements'],
  });
  assertConnectMode(account.livemode, 'account');
  if (account.id !== accountId) throw new HttpError(409, 'recipient_mismatch', 'Účet Stripe nesouhlasí.');
  const caps = account.configuration?.merchant?.capabilities;
  const chargesEnabled = caps?.card_payments?.status === 'active';
  const payoutsEnabled = caps?.stripe_balance?.payouts?.status === 'active';
  const due = (account.requirements?.entries ?? [])
    .filter(
      (entry) =>
        entry.awaiting_action_from === 'user' &&
        ['currently_due', 'past_due'].includes(entry.minimum_deadline.status),
    )
    .map((entry) => entry.description);
  const detailsSubmitted = !!account.requirements && due.length === 0;
  return {
    accountId: account.id,
    chargesEnabled,
    payoutsEnabled,
    detailsSubmitted,
    onboardingComplete: chargesEnabled && detailsSubmitted && payoutsEnabled,
    requirementsCurrentlyDue: due,
    email: account.contact_email ?? null,
    updatedAt: nowIso,
  };
}

export function resolveConnectAppOrigin(request: Request): string {
  const configured = process.env.STRIPE_CONNECT_APP_URL?.trim();
  if (configured) {
    const url = new URL(configured);
    if (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
    )
      return url.origin;
    throw new HttpError(503, 'invalid_origin', 'Mimo localhost vyžaduje Stripe Connect HTTPS.');
  }
  const url = new URL(request.url);
  if (['localhost', '127.0.0.1'].includes(url.hostname)) return url.origin;
  throw new HttpError(503, 'missing_origin', 'Nastavte STRIPE_CONNECT_APP_URL.');
}

export function sanitizeReturnPath(returnPath: string | undefined): string {
  if (!returnPath || !returnPath.startsWith('/') || returnPath.startsWith('//') || returnPath.includes('\\'))
    return '/';
  return returnPath.slice(0, 300);
}

/**
 * Onboarding majitele restaurace do Stripe Connect (Direct Charges, Stripe-hosted Account Link).
 * Každá restaurace (prodejna) má vlastní připojený účet (`acct_...`), je merchant of record a nese Stripe poplatky.
 */
export async function startOwnerStripeOnboarding(params: {
  ownerUid: string;
  storeId: string;
  actorUid: string;
  ownerEmail?: string | null;
  storeName: string;
  origin: string;
  returnPath?: string;
  db?: Firestore;
  stripeClient?: Stripe;
  nowMs?: number;
}): Promise<{ accountId: string; url: string; stripe: GuestStripeSettings }> {
  const db = params.db ?? adminDb;
  const client = params.stripeClient ?? createStripeConnectClient();
  const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();

  const settings = await getGuestSettings(params.ownerUid, params.storeId, db);
  if (connectLive() && !settings.agreement)
    throw new HttpError(409, 'qr_terms', 'Nejdřív potvrďte údaje a podmínky QR.');
  let accountId = settings.stripe.accountId;

  if (!accountId) {
    const created = await client.v2.core.accounts.create(
      {
        display_name: params.storeName.slice(0, 120),
        ...(params.ownerEmail ? { contact_email: params.ownerEmail } : {}),
        identity: { country: 'cz' },
        dashboard: 'full',
        defaults: {
          currency: 'czk',
          responsibilities: {
            fees_collector: 'stripe',
            losses_collector: 'stripe',
          },
        },
        configuration: {
          merchant: {
            capabilities: {
              card_payments: { requested: true },
            },
          },
        },
        metadata: {
          ownerUid: params.ownerUid,
          storeId: params.storeId,
          app: 'uctarna-restaurant-guest',
          sandboxOnly: String(!connectLive()),
        },
      },
      { idempotencyKey: `guest-connect-acct-v2-${sha256Hex(storeKeyOf(params.ownerUid, params.storeId))}` },
    );
    assertConnectMode(created.livemode, 'create_account');
    accountId = created.id;
  }

  const stripeState = await stripeStatusFromAccount(client, accountId, nowIso);

  const settingsRef = db.doc(guestPaths.settings(params.ownerUid, params.storeId));
  const mapRef = db.doc(guestPaths.stripeAccount(accountId));
  await db.runTransaction(async (tx) => {
    const [settingsSnap, mapSnap] = await Promise.all([tx.get(settingsRef), tx.get(mapRef)]);
    const existing = settingsSnap.data()?.stripe?.accountId;
    const mapped = mapSnap.data();
    if (
      (existing && existing !== accountId) ||
      (mapped && (mapped.ownerUid !== params.ownerUid || mapped.storeId !== params.storeId))
    ) {
      throw new HttpError(409, 'recipient_mismatch', 'Účet Stripe je spojený s jinou provozovnou.');
    }
    tx.set(
      settingsRef,
      compact({
        stripe: stripeState,
        ...(!stripeState.onboardingComplete ? { onlinePaymentEnabled: false } : {}),
        updatedAt: nowIso,
        updatedBy: params.actorUid,
      }),
      { merge: true },
    );
    tx.set(mapRef, { accountId, ownerUid: params.ownerUid, storeId: params.storeId, updatedAt: nowIso });
  });

  const basePath = sanitizeReturnPath(params.returnPath);
  const sep = basePath.includes('?') ? '&' : '?';
  const returnUrl = `${params.origin}${basePath}${sep}guestStripe=return&storeId=${encodeURIComponent(params.storeId)}`;
  const refreshUrl = `${params.origin}${basePath}${sep}guestStripe=refresh&storeId=${encodeURIComponent(params.storeId)}`;

  const link = await client.v2.core.accountLinks.create({
    account: accountId,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        return_url: returnUrl,
        refresh_url: refreshUrl,
        collection_options: { fields: 'currently_due' },
      },
    },
  });

  assertConnectMode(link.livemode, 'account_link');
  return { accountId, url: link.url, stripe: stripeState };
}

export async function syncOwnerStripeAccount(params: {
  ownerUid: string;
  storeId: string;
  actorUid?: string | null;
  db?: Firestore;
  stripeClient?: Stripe;
  nowMs?: number;
}): Promise<GuestStripeSettings> {
  const db = params.db ?? adminDb;
  const settings = await getGuestSettings(params.ownerUid, params.storeId, db);
  if (!settings.stripe.accountId) {
    return settings.stripe;
  }
  const client = params.stripeClient ?? createStripeConnectClient();

  const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();
  const stripeState = await stripeStatusFromAccount(client, settings.stripe.accountId, nowIso);

  const settingsRef = db.doc(guestPaths.settings(params.ownerUid, params.storeId));
  await settingsRef.set(
    compact({
      stripe: stripeState,
      ...(!stripeState.onboardingComplete ? { onlinePaymentEnabled: false } : {}),
      updatedAt: nowIso,
      ...(params.actorUid ? { updatedBy: params.actorUid } : {}),
    }),
    { merge: true },
  );
  return stripeState;
}

function buildStripeLineItems(lines: Line[]): Stripe.Checkout.SessionCreateParams.LineItem[] {
  // Checkout v režimu payment přijímá nejvýše 100 řádků.
  if (lines.length > 99) {
    return [
      {
        quantity: 1,
        price_data: {
          currency: 'czk',
          unit_amount: cents(lines),
          product_data: { name: 'Objednávka v restauraci' },
        },
      },
    ];
  }
  const items: Stripe.Checkout.SessionCreateParams.LineItem[] = [];
  for (const line of lines) {
    const unitAmount = cents([line]);
    const quantity = 1;
    items.push({
      quantity,
      price_data: {
        currency: 'czk',
        unit_amount: unitAmount,
        product_data: {
          name: (line.quantity === 1 ? line.productName : `Část položky · ${line.productName}`).slice(0, 120),
        },
      },
    });
  }
  return items;
}

/**
 * Idempotentní vypořádání ověřené zaplacené Stripe Checkout session přes `settleOnline` z `@/lib/restaurant/payment`.
 */
export async function settleVerifiedPaidSession(params: {
  session: Stripe.Checkout.Session;
  connectedAccountId: string;
  orderDoc: GuestOrderDoc;
  db?: Firestore;
  settleFn?: SettleOnlineFn;
  nowMs?: number;
  paidEventSeconds?: number;
}): Promise<{ settled: boolean; duplicate: boolean }> {
  const db = params.db ?? adminDb;
  const settleFn = params.settleFn ?? defaultSettleOnline;
  const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();
  const { session, connectedAccountId, orderDoc } = params;

  assertConnectMode(session.livemode, 'settle');
  if (
    session.metadata?.sandboxOnly !== String(!connectLive()) ||
    session.metadata?.connectedAccountId !== connectedAccountId ||
    session.metadata?.orderId !== orderDoc.orderId ||
    session.metadata?.billId !== orderDoc.billId ||
    session.metadata?.ownerUid !== orderDoc.ownerUid ||
    session.metadata?.storeId !== orderDoc.storeId ||
    (orderDoc.stripeSessionId && orderDoc.stripeSessionId !== session.id) ||
    (orderDoc.status !== 'paid' && session.metadata?.lock !== orderDoc.stripeLock)
  )
    throw new HttpError(409, 'session_mismatch', 'Relace neodpovídá účtu.');
  if (session.status !== 'complete' || session.payment_status !== 'paid') {
    throw new HttpError(409, 'payment_not_paid', 'Platba ještě není uhrazena.');
  }
  if (session.currency?.toLowerCase() !== 'czk') {
    throw new HttpError(400, 'currency_mismatch', 'Neplatná měna platby.');
  }
  if (typeof session.amount_total !== 'number' || session.amount_total !== orderDoc.amountCents) {
    throw new HttpError(409, 'amount_mismatch', 'Zaplacená částka neodpovídá účtu.');
  }
  if (orderDoc.stripeAccountId !== connectedAccountId) {
    throw new HttpError(403, 'recipient_mismatch', 'Příjemce platby neodpovídá této provozovně.');
  }

  if (orderDoc.status === 'paid' && orderDoc.settledAt) {
    return { settled: true, duplicate: true };
  }

  const lock = orderDoc.stripeLock || session.metadata?.lock;
  if (!lock) {
    throw new HttpError(409, 'lock_missing', 'Chybí zámek účtu pro vypořádání.');
  }

  // Session.created is the start of Checkout. Use the signed payment event
  // on delayed webhook delivery, or the first verified paid observation.
  const eventMs = (params.paidEventSeconds ?? 0) * 1000;
  const paidAt =
    orderDoc.paidAt ??
    (eventMs > 0 &&
    eventMs <= Date.parse(nowIso) &&
    eventMs >= Math.floor(Date.parse(orderDoc.lockedAt ?? orderDoc.createdAt) / 1000) * 1000
      ? new Date(eventMs).toISOString()
      : nowIso);
  await settleFn(
    orderDoc.ownerUid,
    orderDoc.storeId,
    orderDoc.billId,
    lock,
    session.amount_total,
    orderDoc.orderId,
    orderDoc.tipCents,
    new Date(paidAt),
  );

  const paymentIntentId =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : (session.payment_intent?.id ?? null);

  await db.doc(guestPaths.order(orderDoc.orderId)).set(
    {
      status: 'paid',
      paidAt,
      settledAt: nowIso,
      stripeLock: null,
      stripeCheckoutUrl: null,
      stripePaymentIntentId: paymentIntentId,
      stripeSessionId: session.id,
      updatedAt: nowIso,
    },
    { merge: true },
  );

  return { settled: true, duplicate: false };
}

/**
 * Uzamkne schválený účet a vytvoří Direct Charge Stripe-hosted Checkout Session na připojeném účtu restaurace.
 */
export async function createGuestStripeCheckout(params: {
  orderId: string;
  orderSecret: string;
  rawToken: string;
  origin: string;
  db?: Firestore;
  stripeClient?: Stripe;
  settleFn?: SettleOnlineFn;
  nowMs?: number;
}): Promise<{ url: string; sessionId: string; lock: string } | { alreadyPaid: true }> {
  const db = params.db ?? adminDb;
  const nowMs = params.nowMs ?? Date.now();
  const order = await loadVerifiedGuestOrder(params.orderId, params.orderSecret, db);
  if (order.tokenHash !== sha256Hex(params.rawToken))
    throw new HttpError(403, 'wrong_table', 'Objednávka nepatří tomuto stolu.');
  const settings = await getGuestSettings(order.ownerUid, order.storeId, db);

  if (!settings.enabled || !settings.onlinePaymentEnabled) {
    throw new HttpError(403, 'online_payment_disabled', 'Online platby nejsou v této provozovně povoleny.');
  }
  const accountId = settings.stripe.accountId;
  if (!accountId || !stripeReady(settings.stripe)) {
    throw new HttpError(503, 'stripe_account_not_ready', 'Provozovna nemá dokončené napojení na Stripe.');
  }

  const client = params.stripeClient ?? createStripeConnectClient();

  if (!isStripeConnectWebhookConfigured()) {
    throw new HttpError(
      503,
      'stripe_webhook_unconfigured',
      'Online platba není dostupná. Zaplaťte u obsluhy.',
    );
  }

  if (
    !order.stripeLock &&
    !stripeReady(await stripeStatusFromAccount(client, accountId, new Date(nowMs).toISOString()))
  ) {
    throw new HttpError(
      409,
      'stripe_account_not_ready',
      'Restaurace teď nepřijímá platby kartou. Obraťte se na obsluhu.',
    );
  }
  const locked = await lockBillForCheckout({
    orderId: params.orderId,
    orderSecret: params.orderSecret,
    stripeAccountId: accountId,
    db,
    nowMs,
  });

  if (locked.alreadyLocked && locked.orderDoc.stripeSessionId) {
    const existing = await client.checkout.sessions.retrieve(
      locked.orderDoc.stripeSessionId,
      {},
      {
        stripeAccount: accountId,
      },
    );
    assertConnectMode(existing.livemode, 'existing_checkout');

    if (existing.status === 'open' && existing.url) {
      return { url: existing.url, sessionId: existing.id, lock: locked.lock };
    }
    if (existing.status === 'complete' && existing.payment_status === 'paid') {
      await settleVerifiedPaidSession({
        session: existing,
        connectedAccountId: accountId,
        orderDoc: locked.orderDoc,
        db,
        settleFn: params.settleFn,
        nowMs,
      });
      return { alreadyPaid: true };
    }
    if (existing.status === 'expired') {
      await releaseBillLock({
        ownerUid: locked.orderDoc.ownerUid,
        storeId: locked.orderDoc.storeId,
        billId: locked.orderDoc.billId,
        orderId: locked.orderDoc.orderId,
        expectedLock: locked.lock,
        reason: 'verified_expired_before_retry',
        db,
        nowMs,
      });
      throw new HttpError(409, 'expired', 'Platnost platby skončila. Zkontrolujte výběr.');
    } else {
      throw new HttpError(409, 'checkout_in_progress', 'Platba se právě zpracovává. Chvíli prosím vyčkejte.');
    }
  }

  const lineItems = buildStripeLineItems(locked.bill.lines);
  const tip = locked.orderDoc.tipCents ?? 0;
  if (tip)
    lineItems.push({
      quantity: 1,
      price_data: { currency: 'czk', unit_amount: tip, product_data: { name: 'Spropitné' } },
    });
  const expectedAmountCents = cents(locked.bill.lines) + tip;
  if (expectedAmountCents < STRIPE_MIN_CZK_CENTS || expectedAmountCents !== locked.amountCents) {
    throw new HttpError(409, 'amount_mismatch', 'Částka objednávky se změnila. Obnovte stránku.');
  }

  const expiresAtUnix = Math.floor(Date.parse(locked.orderDoc.lockedAt!) / 1000) + CHECKOUT_TTL_SEC;
  const successUrl = `${params.origin}/menu/${encodeURIComponent(params.rawToken)}?order=${encodeURIComponent(
    params.orderId,
  )}&payment=success&session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = `${params.origin}/menu/${encodeURIComponent(params.rawToken)}?order=${encodeURIComponent(
    params.orderId,
  )}&payment=cancelled`;

  let session: Stripe.Checkout.Session;
  try {
    session = await client.checkout.sessions.create(
      {
        mode: 'payment',
        adaptive_pricing: { enabled: false },
        integration_identifier: 'uctarna_qr_tsvkzqnp',
        allowed_payment_method_types: ['card'],
        locale: 'cs',
        expires_at: expiresAtUnix,
        line_items: lineItems,
        metadata: {
          ownerUid: locked.orderDoc.ownerUid,
          storeId: locked.orderDoc.storeId,
          billId: locked.orderDoc.billId,
          orderId: locked.orderDoc.orderId,
          lock: locked.lock,
          expectedAmountCents: String(locked.amountCents),
          connectedAccountId: accountId,
          sandboxOnly: String(!connectLive()),
        },
        payment_intent_data: {
          metadata: {
            ownerUid: locked.orderDoc.ownerUid,
            storeId: locked.orderDoc.storeId,
            billId: locked.orderDoc.billId,
            orderId: locked.orderDoc.orderId,
            lock: locked.lock,
            connectedAccountId: accountId,
          },
        },
        success_url: successUrl,
        cancel_url: cancelUrl,
      },
      {
        stripeAccount: accountId,
        idempotencyKey: `guest-checkout-${locked.lock}`,
      },
    );
  } catch (err) {
    // Uvolníme zámek POUZE pokud Stripe prokazatelně odmítl požadavek 4xx (session nevznikla).
    // Při síťové chybě / 5xx zámek ponecháme, aby nemohla vzniknout dvojí platba.
    const statusCode = (err as { statusCode?: number; type?: string })?.statusCode;
    if (
      !locked.alreadyLocked &&
      ((statusCode === 400 && (err as { type?: string }).type === 'StripeInvalidRequestError') ||
        statusCode === 401 ||
        statusCode === 403)
    ) {
      await releaseBillLock({
        ownerUid: locked.orderDoc.ownerUid,
        storeId: locked.orderDoc.storeId,
        billId: locked.orderDoc.billId,
        orderId: locked.orderDoc.orderId,
        expectedLock: locked.lock,
        reason: 'stripe_rejected_4xx',
        db,
        nowMs,
      });
    }
    throw err;
  }

  assertConnectMode(session.livemode, 'created_checkout');
  if (
    session.currency !== 'czk' ||
    session.amount_total !== expectedAmountCents ||
    session.metadata?.sandboxOnly !== String(!connectLive()) ||
    session.metadata?.lock !== locked.lock ||
    session.metadata.connectedAccountId !== accountId
  ) {
    throw new HttpError(409, 'checkout_mismatch', 'Stripe vrátil jinou částku nebo příjemce.');
  }
  if (!session.url) {
    throw new HttpError(502, 'stripe_missing_url', 'Stripe nevrátil platební odkaz.');
  }

  // Opožděná odpověď nesmí přepsat novější Checkout ani již uzavřenou objednávku.
  const ref = db.doc(guestPaths.order(params.orderId));
  await db.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data();
    if (
      current?.stripeLock !== locked.lock ||
      current.status !== 'checkout_pending' ||
      (current.stripeSessionId && current.stripeSessionId !== session.id)
    ) {
      throw new HttpError(409, 'checkout_changed', 'Platba se změnila. Obnovte objednávku.');
    }
    tx.set(
      ref,
      {
        stripeSessionId: session.id,
        stripeCheckoutUrl: session.url,
        updatedAt: new Date(nowMs).toISOString(),
      },
      { merge: true },
    );
  });

  return { url: session.url, sessionId: session.id, lock: locked.lock };
}

/**
 * Zruší rozpracovaný Checkout a uvolní `bill.lock` POUZE po ověření u Stripe, že session je `expired`.
 * Pokud mezitím platba proběhla (`complete` + `paid`), zámek NEUVOLNÍ a objednávku idempotentně vypořádá!
 */
export async function cancelGuestStripeCheckout(params: {
  orderId: string;
  orderSecret: string;
  db?: Firestore;
  stripeClient?: Stripe;
  settleFn?: SettleOnlineFn;
  nowMs?: number;
}): Promise<{ released: boolean; settled: boolean }> {
  const db = params.db ?? adminDb;
  const nowMs = params.nowMs ?? Date.now();
  const order = await loadVerifiedGuestOrder(params.orderId, params.orderSecret, db);

  if (order.status === 'paid') {
    return { released: false, settled: true };
  }
  if (!order.stripeLock || !order.stripeAccountId) {
    return { released: false, settled: false };
  }
  if (!order.stripeSessionId) {
    // Bez `stripeSessionId` nemůžeme ověřit stav u Stripe — zámek naslepo neuvolňujeme!
    throw new HttpError(
      409,
      'cannot_verify_checkout_cancellation',
      'Stav platby u Stripe nelze ověřit; zámek zůstává aktivní do potvrzení.',
    );
  }

  const client = params.stripeClient ?? createStripeConnectClient();
  let session = await client.checkout.sessions.retrieve(
    order.stripeSessionId,
    {},
    {
      stripeAccount: order.stripeAccountId,
    },
  );
  assertConnectMode(session.livemode, 'cancel_retrieve');

  if (session.status === 'complete' && session.payment_status === 'paid') {
    await settleVerifiedPaidSession({
      session,
      connectedAccountId: order.stripeAccountId,
      orderDoc: order,
      db,
      settleFn: params.settleFn,
      nowMs,
    });
    return { released: false, settled: true };
  }

  if (session.status === 'open') {
    session = await client.checkout.sessions.expire(
      session.id,
      {},
      {
        stripeAccount: order.stripeAccountId,
      },
    );
    assertConnectMode(session.livemode, 'cancel_expire');
  }

  if (session.status !== 'expired') {
    throw new HttpError(
      409,
      'checkout_not_expired',
      'Platební relace ještě nebyla ukončena. Zkuste to za okamžik znovu.',
    );
  }

  const { released } = await releaseBillLock({
    ownerUid: order.ownerUid,
    storeId: order.storeId,
    billId: order.billId,
    orderId: order.orderId,
    expectedLock: order.stripeLock,
    reason: 'guest_cancelled_verified_expired',
    db,
    nowMs,
  });

  return { released, settled: false };
}

/**
 * Při návratu hosta ze Stripe (`?payment=success`) ověří stav session u Stripe na připojeném účtu.
 * Pokud webhook ještě nedorazil, může bezpečně idempotentně vypořádat zaplacenou session;
 * pokud je expirovaná, uvolní zámek.
 */
export async function reconcileGuestCheckoutStatus(params: {
  orderDoc: GuestOrderDoc;
  db?: Firestore;
  stripeClient?: Stripe;
  settleFn?: SettleOnlineFn;
  nowMs?: number;
}): Promise<void> {
  const { orderDoc } = params;
  if (orderDoc.status === 'paid') return;
  if (!orderDoc.stripeSessionId || !orderDoc.stripeAccountId || !orderDoc.stripeLock) return;
  if (!isStripeConnectConfigured() && !params.stripeClient) return;

  const db = params.db ?? adminDb;
  const client = params.stripeClient ?? createStripeConnectClient();
  const nowMs = params.nowMs ?? Date.now();

  const session = await client.checkout.sessions.retrieve(
    orderDoc.stripeSessionId,
    {},
    {
      stripeAccount: orderDoc.stripeAccountId,
    },
  );
  assertConnectMode(session.livemode, 'reconcile');

  if (session.status === 'complete' && session.payment_status === 'paid') {
    await settleVerifiedPaidSession({
      session,
      connectedAccountId: orderDoc.stripeAccountId,
      orderDoc,
      db,
      settleFn: params.settleFn,
      nowMs,
    });
  } else if (session.status === 'expired') {
    await releaseBillLock({
      ownerUid: orderDoc.ownerUid,
      storeId: orderDoc.storeId,
      billId: orderDoc.billId,
      orderId: orderDoc.orderId,
      expectedLock: orderDoc.stripeLock,
      reason: 'verified_expired_on_sync',
      db,
      nowMs,
    });
  }
}

export interface WebhookHandleResult {
  status: number;
  handled: boolean;
  duplicate?: boolean;
  ignored?: boolean;
  eventType?: string;
}

/**
 * Zpracování podepsaného Connected Account webhooku ze Stripe.
 * - Ověří podpis tajemstvím pro zvolený režim Connect
 * - Ověří režim události
 * - Ověří připojený účet (`event.account`) proti záznamu provozovny i objednávky (verify recipient)
 * - Zajišťuje idempotentní opakování při výpadku (retry) přes `restaurantGuestWebhookEvents/{eventId}`
 */
export async function handleConnectedAccountWebhook(params: {
  rawBody: string;
  signature: string;
  webhookSecret?: string;
  db?: Firestore;
  stripeClient?: Stripe;
  settleFn?: SettleOnlineFn;
  nowMs?: number;
}): Promise<WebhookHandleResult> {
  const db = params.db ?? adminDb;
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const secret = (params.webhookSecret ?? connectWebhookSecret() ?? '').trim();
  if (!secret) {
    throw new HttpError(503, 'webhook_unconfigured', 'Chybí podpisové tajemství Stripe Connect.');
  }

  const client = params.stripeClient ?? createStripeConnectClient();
  let event: Stripe.Event;
  try {
    event = client.webhooks.constructEvent(params.rawBody, params.signature, secret);
  } catch {
    throw new HttpError(400, 'invalid_signature', 'Neplatný podpis Stripe webhooku.');
  }

  // Production Connect endpoints may also receive signed test events.
  if (connectLive() && event.livemode === false) return { status: 200, handled: false, ignored: true };
  assertConnectMode(event.livemode, 'webhook');

  const connectedAccountId =
    typeof event.account === 'string' && event.account.startsWith('acct_') ? event.account : null;
  if (!connectedAccountId) {
    throw new HttpError(
      400,
      'missing_connected_account',
      'Chybí identifikátor připojeného účtu (event.account).',
    );
  }

  const eventRef = db.doc(guestPaths.webhookEvent(event.id));
  const claim = await db.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    const data = snap.data() as Record<string, unknown> | undefined;
    if (data?.status === 'done') {
      return { alreadyDone: true, inFlight: false };
    }
    const attempts = typeof data?.attempts === 'number' ? data.attempts : 0;
    const lockedUntil = typeof data?.lockedUntilMs === 'number' ? data.lockedUntilMs : 0;
    if (data?.status === 'processing' && lockedUntil > nowMs) {
      return { alreadyDone: false, inFlight: true };
    }
    tx.set(
      eventRef,
      {
        eventId: event.id,
        type: event.type,
        account: connectedAccountId,
        status: 'processing',
        attempts: attempts + 1,
        lockedUntilMs: nowMs + 60_000,
        updatedAt: nowIso,
      },
      { merge: true },
    );
    return { alreadyDone: false, inFlight: false };
  });

  if (claim.alreadyDone) {
    return { status: 200, handled: true, duplicate: true, eventType: event.type };
  }
  if (claim.inFlight) {
    throw new HttpError(409, 'event_in_flight', 'Událost se právě zpracovává.');
  }

  try {
    const accountMapSnap = await db.doc(guestPaths.stripeAccount(connectedAccountId)).get();
    if (!accountMapSnap.exists) {
      await eventRef.set(
        { status: 'done', note: 'unknown_account_ignored', updatedAt: nowIso },
        { merge: true },
      );
      return { status: 200, handled: false, ignored: true, eventType: event.type };
    }
    const mapped = accountMapSnap.data() as { ownerUid: string; storeId: string };
    const settings = await getGuestSettings(mapped.ownerUid, mapped.storeId, db);
    if (settings.stripe.accountId !== connectedAccountId) {
      throw new HttpError(403, 'recipient_mismatch', 'Připojený účet neodpovídá nastavení provozovny.');
    }

    if (event.type === 'account.updated') {
      const account = event.data.object as Stripe.Account;
      if (account.id !== connectedAccountId) {
        throw new HttpError(400, 'account_id_mismatch', 'ID účtu v události neodpovídá event.account.');
      }
      // Stripe nezaručuje pořadí událostí. Starší snapshot nesmí znovu povolit platby.
      await syncOwnerStripeAccount({
        ownerUid: mapped.ownerUid,
        storeId: mapped.storeId,
        stripeClient: client,
        db,
        nowMs,
      });
      await eventRef.set({ status: 'done', updatedAt: nowIso }, { merge: true });
      return { status: 200, handled: true, eventType: event.type };
    }

    if (
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded' ||
      event.type === 'checkout.session.async_payment_failed' ||
      event.type === 'checkout.session.expired'
    ) {
      const payloadSession = event.data.object as Stripe.Checkout.Session;
      const meta = payloadSession.metadata ?? {};
      const orderId = meta.orderId;
      const lock = meta.lock;

      if (!orderId || !lock || meta.sandboxOnly !== String(!connectLive())) {
        await eventRef.set(
          { status: 'done', note: 'unrelated_session_ignored', updatedAt: nowIso },
          { merge: true },
        );
        return { status: 200, handled: false, ignored: true, eventType: event.type };
      }

      // Přísné ověření příjemce (recipient verification)
      if (
        meta.connectedAccountId !== connectedAccountId ||
        meta.ownerUid !== mapped.ownerUid ||
        meta.storeId !== mapped.storeId
      ) {
        throw new HttpError(
          403,
          'recipient_mismatch',
          'Metadata relace neodpovídají připojenému účtu provozovny.',
        );
      }

      const orderSnap = await db.doc(guestPaths.order(orderId)).get();
      if (!orderSnap.exists) {
        throw new HttpError(404, 'order_not_found', 'Objednávka pro webhook nebyla nalezena.');
      }
      const orderDoc = orderSnap.data() as GuestOrderDoc;
      // Po ručním zrušení dorazí ještě událost původní relace.
      if (
        event.type === 'checkout.session.expired' &&
        orderDoc.stripeLock !== lock &&
        orderDoc.ownerUid === mapped.ownerUid &&
        orderDoc.storeId === mapped.storeId
      ) {
        await eventRef.set({ status: 'done', note: 'obsolete_expiry', updatedAt: nowIso }, { merge: true });
        return { status: 200, handled: false, ignored: true, eventType: event.type };
      }
      if (
        orderDoc.ownerUid !== mapped.ownerUid ||
        orderDoc.storeId !== mapped.storeId ||
        orderDoc.stripeAccountId !== connectedAccountId ||
        (orderDoc.stripeSessionId && orderDoc.stripeSessionId !== payloadSession.id) ||
        (orderDoc.status !== 'paid' && orderDoc.stripeLock !== lock)
      ) {
        throw new HttpError(
          403,
          'order_recipient_mismatch',
          'Objednávka neodpovídá připojenému účtu nebo zámku.',
        );
      }

      // Znovu načteme autoritativní stav Checkout Session ze Stripe na připojeném účtu
      const authoritative = await client.checkout.sessions.retrieve(
        payloadSession.id,
        {},
        {
          stripeAccount: connectedAccountId,
        },
      );
      assertConnectMode(authoritative.livemode, 'webhook_retrieve');

      if (
        event.type === 'checkout.session.completed' ||
        event.type === 'checkout.session.async_payment_succeeded'
      ) {
        if (authoritative.payment_status === 'paid') {
          await settleVerifiedPaidSession({
            paidEventSeconds: event.created,
            session: authoritative,
            connectedAccountId,
            orderDoc,
            db,
            settleFn: params.settleFn,
            nowMs,
          });
        }
      } else if (
        event.type === 'checkout.session.expired' ||
        event.type === 'checkout.session.async_payment_failed'
      ) {
        if (authoritative.payment_status === 'paid' && authoritative.status === 'complete') {
          // Nikdy neuvolňujeme zámek, pokud je relace ve skutečnosti zaplacená!
          await settleVerifiedPaidSession({
            session: authoritative,
            connectedAccountId,
            orderDoc,
            db,
            settleFn: params.settleFn,
            nowMs,
          });
        } else if (
          authoritative.status === 'expired' ||
          (event.type === 'checkout.session.async_payment_failed' &&
            authoritative.payment_status === 'unpaid')
        ) {
          await releaseBillLock({
            ownerUid: orderDoc.ownerUid,
            storeId: orderDoc.storeId,
            billId: orderDoc.billId,
            orderId: orderDoc.orderId,
            expectedLock: lock,
            reason: `webhook_${event.type}`,
            db,
            nowMs,
          });
        }
      }

      await eventRef.set({ status: 'done', orderId, updatedAt: nowIso }, { merge: true });
      return { status: 200, handled: true, eventType: event.type };
    }

    await eventRef.set({ status: 'done', note: 'unhandled_type', updatedAt: nowIso }, { merge: true });
    return { status: 200, handled: false, ignored: true, eventType: event.type };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await eventRef.set(
      {
        status: 'failed',
        lastError: message.slice(0, 500),
        lockedUntilMs: 0,
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
    throw err;
  }
}
