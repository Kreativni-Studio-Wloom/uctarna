import type { Store } from '@/types';
import { guestEetProblem } from '@/lib/restaurant/guestEet';
import { QR_TERMS, sellerSchema } from '@/lib/restaurant/guestLegal';
import { resolveConnectAppOrigin, syncOwnerStripeAccount } from '@/lib/restaurant/guestStripe';
import { z } from 'zod';
import { adminDb } from '@/lib/firebase-admin';
import { HttpError, ID_RE, compact } from '@/lib/eet/db';
import { parseJson } from '@/lib/eet/http';
import { guestErrorReply, guestJson } from '@/lib/restaurant/guestHttp';
import { buildAdminCatalogList, loadStoreProducts } from '@/lib/restaurant/guestOrder';
import {
  getGuestSettings,
  guestPaths,
  listStoreTokens,
  loadLiveState,
  normalizeSettings,
  requireStaffGuestAccess,
} from '@/lib/restaurant/guestStore';
import {
  connectLive,
  isStripeConnectConfigured,
  isStripeConnectWebhookConfigured,
} from '@/lib/restaurant/guestConnect';
import {
  stripeReady,
  type GuestSettingsAdminResponse,
  type GuestSettingsDoc,
} from '@/lib/restaurant/guestTypes';

function visibleSettings(settings: GuestSettingsDoc, isOwner: boolean) {
  return isOwner
    ? settings
    : { ...settings, stripe: { ...settings.stripe, email: null, requirementsCurrentlyDue: [] } };
}

const idSchema = z.string().regex(ID_RE);

const updateSchema = z.object({
  storeId: idSchema,
  ownerUid: idSchema.optional(),
  seller: sellerSchema.optional(),
  acceptQrTerms: z.literal(QR_TERMS).optional(),
  enabled: z.boolean().optional(),
  paymentOnly: z.boolean().optional(),
  onlinePaymentEnabled: z.boolean().optional(),
  allowedProductIds: z.array(idSchema).max(2000).optional(),
  allowedExtraIds: z.array(idSchema).max(500).optional(),
  unavailableProductIds: z.array(idSchema).max(2000).optional(),
  welcomeMessage: z.string().max(200).optional(),
  maxOrderItems: z.number().int().min(1).max(60).optional(),
  maxOrderAmountCzk: z.number().int().min(50).max(100000).optional(),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const storeId = url.searchParams.get('storeId') ?? '';
    const ownerUid = url.searchParams.get('ownerUid');
    const access = await requireStaffGuestAccess(request, storeId, ownerUid);

    const [settings, live, productsMap, tokens] = await Promise.all([
      getGuestSettings(access.ownerUid, access.storeId),
      loadLiveState(access.ownerUid, access.storeId),
      loadStoreProducts(access.ownerUid, access.storeId),
      listStoreTokens(access.ownerUid, access.storeId),
    ]);

    const barProductIds = Array.isArray(live?.bar) ? live.bar : [];
    const eet = access.store.eet as Store['eet'];
    const payload: GuestSettingsAdminResponse = {
      settings: visibleSettings(settings, access.isOwner),
      sellerDraft: {
        name: String(access.store.companyName || ''),
        ico: String(access.store.ico || ''),
        address: String(access.store.companyAddress || ''),
        register: '',
        email: '',
        phone: '',
      },
      menuOrigin: process.env.STRIPE_CONNECT_APP_URL?.trim() ? resolveConnectAppOrigin(request) : null,
      stripeConfigured: isStripeConnectConfigured(),
      stripeSandboxMode: !connectLive(),
      eetEnabled: eet?.enabled === true,
      eetProblem: guestEetProblem(eet),
      tipsAreBusinessIncome: eet?.tipsAreBusinessIncome !== false,
      stripeWebhookConfigured: isStripeConnectWebhookConfigured(),
      storeName: typeof access.store.name === 'string' ? access.store.name : 'Restaurace',
      storeType: typeof access.store.type === 'string' ? access.store.type : '',
      rooms: Array.isArray(live?.rooms) ? live.rooms : [],
      barProductIds,
      products: buildAdminCatalogList(productsMap, barProductIds),
      tokens,
      isOwner: access.isOwner,
    };

    return guestJson(payload);
  } catch (e) {
    return guestErrorReply(e, 'admin/settings GET');
  }
}

export async function PUT(request: Request) {
  try {
    const body = await parseJson(request, updateSchema);
    const access = await requireStaffGuestAccess(request, body.storeId, body.ownerUid);

    const ref = adminDb.doc(guestPaths.settings(access.ownerUid, access.storeId));
    if (
      body.onlinePaymentEnabled &&
      access.isOwner &&
      isStripeConnectConfigured() &&
      isStripeConnectWebhookConfigured()
    ) {
      await syncOwnerStripeAccount({
        ownerUid: access.ownerUid,
        storeId: access.storeId,
        actorUid: access.actorUid,
      });
    }
    const merged = await adminDb.runTransaction(async (tx) => {
      const current = normalizeSettings((await tx.get(ref)).data());
      const nowIso = new Date().toISOString();
      if ((body.seller || body.acceptQrTerms) && (!access.isOwner || !body.seller || !body.acceptQrTerms)) {
        throw new HttpError(403, 'owner_required', 'Údaje a dodatek potvrzuje majitel restaurace.');
      }
      const agreement =
        body.seller && body.acceptQrTerms
          ? {
              seller: body.seller,
              version: body.acceptQrTerms,
              at: nowIso,
              by: access.actorUid,
            }
          : current.agreement;
      if (connectLive() && (body.enabled || body.onlinePaymentEnabled) && !agreement) {
        throw new HttpError(409, 'qr_terms', 'Nejdřív musí majitel potvrdit údaje a podmínky pro hosty.');
      }

      if (
        body.onlinePaymentEnabled !== undefined &&
        body.onlinePaymentEnabled !== current.onlinePaymentEnabled
      ) {
        if (!access.isOwner) {
          throw new HttpError(
            403,
            'owner_required',
            'Online platby Stripe může zapnout nebo vypnout pouze majitel.',
          );
        }
        if (body.onlinePaymentEnabled) {
          if (!(body.enabled ?? current.enabled))
            throw new HttpError(409, 'qr_disabled', 'Nejdřív zapněte QR kódy pro hosty.');
          const store = await tx.get(adminDb.doc(guestPaths.store(access.ownerUid, access.storeId)));
          const issue = guestEetProblem(store.data()?.eet);
          if (issue) throw new HttpError(409, 'qr_eet_unavailable', issue);
          if (!isStripeConnectConfigured()) {
            throw new HttpError(
              503,
              'stripe_connect_unconfigured',
              'Propojení se Stripe zatím není dostupné.',
            );
          }
          if (!isStripeConnectWebhookConfigured()) {
            throw new HttpError(
              503,
              'stripe_webhook_unconfigured',
              'Potvrzování plateb zatím není dostupné.',
            );
          }
          if (!stripeReady(current.stripe)) {
            throw new HttpError(
              409,
              'stripe_onboarding_required',
              'Před zapnutím online plateb dokončete ověření plateb i výplat ve Stripe.',
            );
          }
        }
      }

      const next = normalizeSettings({
        ...current,
        agreement,
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        ...(body.paymentOnly !== undefined ? { paymentOnly: body.paymentOnly } : {}),
        ...(body.onlinePaymentEnabled !== undefined
          ? { onlinePaymentEnabled: body.onlinePaymentEnabled }
          : {}),
        ...(body.allowedProductIds !== undefined ? { allowedProductIds: body.allowedProductIds } : {}),
        ...(body.allowedExtraIds !== undefined ? { allowedExtraIds: body.allowedExtraIds } : {}),
        ...(body.unavailableProductIds !== undefined
          ? { unavailableProductIds: body.unavailableProductIds }
          : {}),
        ...(body.welcomeMessage !== undefined ? { welcomeMessage: body.welcomeMessage.trim() } : {}),
        ...(body.maxOrderItems !== undefined ? { maxOrderItems: body.maxOrderItems } : {}),
        ...(body.maxOrderAmountCzk !== undefined ? { maxOrderAmountCzk: body.maxOrderAmountCzk } : {}),
        updatedAt: nowIso,
        updatedBy: access.actorUid,
      });

      if (body.seller)
        tx.set(adminDb.collection('restaurantQrAgreements').doc(), {
          ownerUid: access.ownerUid,
          storeId: access.storeId,
          version: QR_TERMS,
          acceptedAt: nowIso,
          actorUid: access.actorUid,
        });
      tx.set(ref, compact(next), { merge: true });
      return next;
    });

    return guestJson({ settings: visibleSettings(merged, access.isOwner) });
  } catch (e) {
    return guestErrorReply(e, 'admin/settings PUT');
  }
}
