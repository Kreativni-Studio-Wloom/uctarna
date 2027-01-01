import { guestEetProblem } from '@/lib/restaurant/guestEet';
import type { Store } from '@/types';
import { tableBills } from '@/lib/restaurant/guestShare';
import { menuOrder, optionsFor } from '@/lib/restaurant/menu';
import { guestErrorReply, guestJson } from '@/lib/restaurant/guestHttp';
import { buildGuestMenuItems, loadStoreProducts } from '@/lib/restaurant/guestOrder';
import { clientIpFromRequest, guestRateLimit, resolveValidQrToken } from '@/lib/restaurant/guestStore';
import {
  connectLive,
  isStripeConnectConfigured,
  isStripeConnectWebhookConfigured,
} from '@/lib/restaurant/guestConnect';
import { stripeReady, type GuestMenuResponse } from '@/lib/restaurant/guestTypes';

export async function GET(request: Request) {
  try {
    const ip = clientIpFromRequest(request);

    const url = new URL(request.url);
    const rawToken = url.searchParams.get('token')?.trim() ?? '';
    const billsOnly = url.searchParams.get('bills') === '1';
    await guestRateLimit(
      billsOnly ? `bills:ip:${ip}:${rawToken.slice(0, 32)}` : `menu:ip:${ip}`,
      billsOnly ? 180 : 120,
      60,
    );
    const qr = await resolveValidQrToken(rawToken);
    const bills = tableBills(qr.live, qr.table.id);
    if (billsOnly) return guestJson({ bills });

    const products = qr.settings.paymentOnly
      ? new Map()
      : await loadStoreProducts(qr.tokenDoc.ownerUid, qr.tokenDoc.storeId);
    const barIds = Array.isArray(qr.live.bar) ? qr.live.bar : [];
    const { items, extras } = buildGuestMenuItems(products, qr.settings, barIds);

    const sections = qr.live.menuRules?.sections ?? [];
    const rank = (category: string) =>
      sections.includes(category) ? sections.indexOf(category) : sections.length;
    const compare = menuOrder(qr.live.menuRules);
    items.sort(
      (a, b) =>
        rank(a.category) - rank(b.category) || a.category.localeCompare(b.category, 'cs') || compare(a, b),
    );
    const onlinePaymentAvailable =
      (!connectLive() || !!qr.settings.agreement) &&
      qr.settings.enabled &&
      qr.settings.onlinePaymentEnabled &&
      isStripeConnectConfigured() &&
      isStripeConnectWebhookConfigured() &&
      !guestEetProblem(qr.store.eet as Store['eet']) &&
      stripeReady(qr.settings.stripe);

    const payload: GuestMenuResponse = {
      seller: qr.settings.agreement?.seller,
      storeName:
        typeof qr.store.name === 'string' && qr.store.name.trim() ? qr.store.name.trim() : 'Restaurace',
      tableId: qr.table.id,
      tableName: qr.table.name || qr.tokenDoc.tableName,
      roomName: qr.room.name || qr.tokenDoc.roomName,
      welcomeMessage: qr.settings.welcomeMessage,
      bills,
      onlinePaymentAvailable,
      stripeSandboxMode: !connectLive(),
      maxOrderItems: qr.settings.maxOrderItems,
      maxOrderAmountCzk: qr.settings.maxOrderAmountCzk,
      tokenExpiresAt: qr.tokenDoc.expiresAt,
      paymentOnly: qr.settings.paymentOnly,
      items: items.map((item) => {
        const dish = qr.live.menuRules?.dishes[item.id];
        const groups = optionsFor(qr.live.menuRules, item.id)?.map((g) => ({
          ...g,
          ids: g.ids.filter((id) => extras.some((e) => e.id === id && e.available)),
        }));
        return {
          ...item,
          groups,
          info: dish?.info,
          allergens: dish?.allergens,
          available: item.available && !groups?.some((g) => g.min > 5 * g.ids.length),
        };
      }),
      extras: extras.map((item) => {
        const dish = qr.live.menuRules?.dishes[item.id];
        return { ...item, info: dish?.info, allergens: dish?.allergens };
      }),
    };

    return guestJson(payload);
  } catch (e) {
    return guestErrorReply(e, 'guest/menu GET');
  }
}
