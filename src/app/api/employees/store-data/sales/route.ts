import { syncPendingSale } from '@/lib/employees/catalogSync';
import { resolveStoreAccess } from '@/lib/employees/server';
import { adminDb } from '@/lib/firebase-admin';
import { z } from 'zod';
import { HttpError, ID_RE } from '@/lib/eet/db';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { reverseLater, settleLater } from '@/lib/loyalty/server/sale';
import {
  createLegacyEmployeeSale,
  deleteStoreSales,
  legacySaleCreateSchema,
  queryRedactedSales,
  updateDispatchStatus,
} from '@/lib/employees/redactedData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchDispatchSchema = z.object({
  storeId: z.string().regex(ID_RE),
  ownerUid: z.string().regex(ID_RE).optional(),
  action: z.enum(['prepare', 'serve']),
  saleIds: z.array(z.string().regex(ID_RE)).min(1).max(100),
});

const deleteSalesSchema = z.object({
  storeId: z.string().regex(ID_RE),
  ownerUid: z.string().regex(ID_RE).optional(),
  saleIds: z.array(z.string().regex(ID_RE)).min(1).max(100),
  reason: z.string().max(200).optional(),
  adjustSoldCount: z.boolean().optional(),
});

/** GET /api/employees/store-data/sales – čtení dokladů prodejny bez `items[*].cost`. */
export async function GET(request: Request) {
  try {
    const uid = await requireUser(request);
    const url = new URL(request.url);
    const storeId = url.searchParams.get('storeId')?.trim() ?? '';
    const ownerUid = url.searchParams.get('ownerUid')?.trim() || undefined;
    const mode = url.searchParams.get('mode')?.trim() ?? 'page';
    if (!ID_RE.test(storeId)) throw new HttpError(400, 'invalid_store', 'Chybí platné ID prodejny.');

    if (mode === 'single') {
      const saleId = url.searchParams.get('saleId')?.trim() ?? '';
      return reply(await queryRedactedSales(uid, storeId, ownerUid, { mode: 'single', saleId }));
    }
    if (mode === 'dispatch') {
      return reply(await queryRedactedSales(uid, storeId, ownerUid, { mode: 'dispatch' }));
    }
    if (mode === 'eetQueue') {
      return reply(await queryRedactedSales(uid, storeId, ownerUid, { mode: 'eetQueue' }));
    }
    if (mode === 'range') {
      const fromRaw = url.searchParams.get('fromMs');
      const toRaw = url.searchParams.get('toMs');
      const fromMs = fromRaw !== null && fromRaw !== '' ? Number(fromRaw) : null;
      const toMs = toRaw !== null && toRaw !== '' ? Number(toRaw) : null;
      if ((fromMs !== null && !Number.isFinite(fromMs)) || (toMs !== null && !Number.isFinite(toMs))) {
        throw new HttpError(400, 'invalid_range', 'Neplatné časové rozmezí.');
      }
      return reply(await queryRedactedSales(uid, storeId, ownerUid, { mode: 'range', fromMs, toMs }));
    }
    if (mode === 'page') {
      const limitRaw = url.searchParams.get('limit');
      const cursor = url.searchParams.get('cursor')?.trim() || null;
      const limit = limitRaw ? Number(limitRaw) : 12;
      if (!Number.isFinite(limit) || limit < 1) {
        throw new HttpError(400, 'invalid_limit', 'Neplatný limit stránky.');
      }
      return reply(await queryRedactedSales(uid, storeId, ownerUid, { mode: 'page', limit, cursor }));
    }

    throw new HttpError(400, 'invalid_mode', 'Neplatný režim dotazu.');
  } catch (e) {
    return errorReply(e, 'employees/store-data/sales:get');
  }
}

/** POST /api/employees/store-data/sales – uložení ne-EET prodeje se serverovým doplněním `cost` a aktualizací `soldCount`. */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    const input = await parseJson(request, legacySaleCreateSchema);
    const result = await createLegacyEmployeeSale(uid, input);
    if (input.sale.loyalty && !input.isTest) {
      settleLater(result.sale.userId, input.storeId, result.saleId);
    }
    return reply(result, 201);
  } catch (e) {
    return errorReply(e, 'employees/store-data/sales:post');
  }
}

/** PATCH /api/employees/store-data/sales – aktualizace stavu výdeje objednávek (`prepared`, `served`). */
export async function PATCH(request: Request) {
  try {
    const uid = await requireUser(request);
    const body = await parseJson(request, z.union([patchDispatchSchema, z.object({
      action: z.literal('syncCatalog'), storeId: z.string().regex(ID_RE),
      ownerUid: z.string().regex(ID_RE), saleId: z.string().regex(ID_RE),
    })]));
    if (body.action === 'syncCatalog') {
      const access = await resolveStoreAccess(uid, body.storeId, body.ownerUid, { requireAll: ['posSell'] });
      await syncPendingSale(adminDb, access.ownerUid, body.storeId, body.saleId);
      return reply({ ok: true });
    }
    const result = await updateDispatchStatus(uid, body.storeId, body.ownerUid, body.action, body.saleIds);
    return reply({ ok: true, ...result });
  } catch (e) {
    return errorReply(e, 'employees/store-data/sales:patch');
  }
}

/** DELETE /api/employees/store-data/sales – smazání ne-EET / testovacích dokladů (s úpravou `soldCount` a věrností). */
export async function DELETE(request: Request) {
  try {
    const uid = await requireUser(request);
    const body = await parseJson(request, deleteSalesSchema);
    const result = await deleteStoreSales(uid, body.storeId, body.ownerUid, body.saleIds, {
      reason: body.reason,
      adjustSoldCount: body.adjustSoldCount,
    });
    for (const saleId of result.loyaltyReversedIds) {
      reverseLater(result.ownerUid, body.storeId, saleId, body.reason ?? 'Doklad smazán');
    }
    return reply({ ok: true, deletedIds: result.deletedIds });
  } catch (e) {
    return errorReply(e, 'employees/store-data/sales:delete');
  }
}
