import { z } from 'zod';
import { HttpError, ID_RE } from '@/lib/eet/db';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import {
  createRedactedProducts,
  deleteRedactedProduct,
  listRedactedProducts,
  productCreateSchema,
  productUpdateSchema,
  updateRedactedProduct,
} from '@/lib/employees/redactedData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const postSchema = z.union([
  z.object({
    storeId: z.string().regex(ID_RE),
    ownerUid: z.string().regex(ID_RE).optional(),
    product: productCreateSchema,
  }),
  z.object({
    storeId: z.string().regex(ID_RE),
    ownerUid: z.string().regex(ID_RE).optional(),
    products: z.array(productCreateSchema).min(1).max(500),
  }),
]);

const patchSchema = z.object({
  storeId: z.string().regex(ID_RE),
  ownerUid: z.string().regex(ID_RE).optional(),
  productId: z.string().regex(ID_RE),
  patch: productUpdateSchema,
});

const deleteSchema = z.object({
  storeId: z.string().regex(ID_RE),
  ownerUid: z.string().regex(ID_RE).optional(),
  productId: z.string().regex(ID_RE),
});

/** GET /api/employees/store-data/products – seznam produktů prodejny bez nákupních cen. */
export async function GET(request: Request) {
  try {
    const uid = await requireUser(request);
    const url = new URL(request.url);
    const storeId = url.searchParams.get('storeId')?.trim() ?? '';
    const ownerUid = url.searchParams.get('ownerUid')?.trim() || undefined;
    const isExtraParam = url.searchParams.get('isExtra');
    if (!ID_RE.test(storeId)) throw new HttpError(400, 'invalid_store', 'Chybí platné ID prodejny.');

    const isExtra = isExtraParam === 'true' ? true : isExtraParam === 'false' ? false : undefined;
    const products = await listRedactedProducts(uid, storeId, ownerUid, { isExtra });
    return reply({ products });
  } catch (e) {
    return errorReply(e, 'employees/store-data/products:get');
  }
}

/** POST /api/employees/store-data/products – přidání produktu/extras nebo hromadný import bez přístupu k nákladům. */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    const body = await parseJson(request, postSchema);
    const list = 'products' in body ? body.products : [body.product];
    const products = await createRedactedProducts(uid, body.storeId, body.ownerUid, list);
    return reply({ products, product: products[0] }, 201);
  } catch (e) {
    return errorReply(e, 'employees/store-data/products:post');
  }
}

/** PATCH /api/employees/store-data/products – úprava necitlivých polí produktu (zachová existující `cost`). */
export async function PATCH(request: Request) {
  try {
    const uid = await requireUser(request);
    const body = await parseJson(request, patchSchema);
    const product = await updateRedactedProduct(uid, body.storeId, body.ownerUid, body.productId, body.patch);
    return reply({ product });
  } catch (e) {
    return errorReply(e, 'employees/store-data/products:patch');
  }
}

/** DELETE /api/employees/store-data/products – smazání produktu (vyžaduje catalogManage + catalogDelete). */
export async function DELETE(request: Request) {
  try {
    const uid = await requireUser(request);
    const body = await parseJson(request, deleteSchema);
    await deleteRedactedProduct(uid, body.storeId, body.ownerUid, body.productId);
    return reply({ ok: true });
  } catch (e) {
    return errorReply(e, 'employees/store-data/products:delete');
  }
}
