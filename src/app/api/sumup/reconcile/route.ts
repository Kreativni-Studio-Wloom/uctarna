import { z } from 'zod';
import { errorReply, parseJson, reply, requireUser, verifyCronSecret } from '@/lib/eet/http';
import { ID_RE } from '@/lib/eet/db';
import { resolveStoreAccess } from '@/lib/employees/server';
import { reconcileAllPending, reconcilePendingPayment } from '@/lib/sumupRecord';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const Body = z.object({
  storeId: z.string().regex(ID_RE),
  ownerUid: z.string().regex(ID_RE).optional(),
  documentId: z.string().regex(ID_RE),
});

/**
 * POST /api/sumup/reconcile { storeId, ownerUid?, documentId } – pokladna (majitel nebo zaměstnanec s posSell):
 * ověří rozpracovanou platbu u SumUp a uloží doklad, nebo ji zahodí.
 * → { state: saved | failed | pending | expired | unknown, result? }
 */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    const { storeId, ownerUid, documentId } = await parseJson(request, Body);
    const access = await resolveStoreAccess(uid, storeId, ownerUid, { requireAll: ['posSell'] });
    const r = await reconcilePendingPayment(access.ownerUid, storeId, documentId, access.ownerUid);
    return reply(r);
  } catch (e) {
    return errorReply(e, 'sumup/reconcile');
  }
}

/** GET – Vercel Cron (Authorization: Bearer CRON_SECRET): dořeší všechny rozpracované platby. */
export async function GET(request: Request) {
  try {
    verifyCronSecret(request);
    return reply(await reconcileAllPending());
  } catch (e) {
    return errorReply(e, 'sumup/reconcile-cron');
  }
}
