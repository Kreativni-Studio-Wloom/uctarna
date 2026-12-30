import { NextRequest, NextResponse } from 'next/server';
import { HttpError, ID_RE } from '@/lib/eet/db';
import { authenticate } from '@/lib/eet/http';
import { assertStorePermission, resolveStoreAccess } from '@/lib/employees/server';
import { recordPendingPayment, recordSumUpPayment } from '@/lib/sumupRecord';

// Uložení prodeje po návratu ze SumUp. Data platby se berou:
//  - z těla požadavku jen od přihlášeného majitele prodejny (ID token, uid = userId),
//  - bez přihlášení jen z rozpracované platby, kterou před odchodem do SumUp založila přihlášená pokladna.
// Do logu nepatří hlavičky ani obsah požadavku (token, jméno zákazníka).

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

/** uid přihlášeného; propadlý nebo chybějící token = null (zbývá rozpracovaná platba). */
async function signedInUid(request: NextRequest): Promise<string | null> {
  if (!request.headers.has('authorization')) return null;
  try {
    return await authenticate(request);
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return bad('Neplatný požadavek');

    // SumUp a starší verze pokladny používají různé názvy parametrů.
    const status = body.status || body['smp-status'] || body['payment_status'] || body['transaction_status'];
    const txCode = body.txCode || body['smp-tx-code'] || body['tx_code'] || body['transaction_code'];
    const foreignTxId = body.foreignTxId || body['foreign-tx-id'] || body['foreign_tx_id'] || body['transaction_id'];
    const documentId = body.documentId || body['document_id'] || foreignTxId;
    const storeId = body.storeId || body['store_id'];
    const userId = body.userId || body['user_id'];

    if (!status) return bad('Chybí status parametr');
    if (!foreignTxId) return bad('Chybí foreignTxId parametr');
    if (!storeId) return bad('Chybí storeId parametr');
    if (!userId) return bad('Chybí userId parametr');
    for (const id of [documentId, storeId, userId]) {
      if (typeof id !== 'string' || !ID_RE.test(id)) return bad('Neplatný identifikátor platby');
    }

    if (status !== 'success') {
      return NextResponse.json({
        success: false,
        message: 'Platba se nezdařila - položky zůstávají v košíku',
      });
    }

    const authUid = await signedInUid(request);
    let effectiveAuthUid: string | null = null;
    if (authUid) {
      if (authUid === userId) {
        await resolveStoreAccess(authUid, storeId, userId, { ownerOnly: true });
        effectiveAuthUid = userId;
      } else {
        const access = await resolveStoreAccess(authUid, storeId, userId, { requireAll: ['posSell'] });
        const discountAmount = body.discountAmount || body['discount_amount'] || 0;
        const discount = body.discount || body['discount_info'] || null;
        if ((typeof discountAmount === 'number' && discountAmount > 0) || discount != null) {
          assertStorePermission(access, 'posDiscount', 'Nemáte oprávnění poskytovat slevy.');
        }
        effectiveAuthUid = access.ownerUid;
      }
    }

    if (!effectiveAuthUid) {
      const result = await recordPendingPayment(userId, storeId, documentId, typeof txCode === 'string' ? txCode : null);
      if (!result) throw new HttpError(401, 'auth_required', 'Uložení platby vyžaduje přihlášení');
      return NextResponse.json(result);
    }

    const amount = body.amount ?? body['payment_amount'] ?? body['total_amount'];
    const cartItems = body.cartItems || body['cart_items'] || body['items'];
    const finalAmount = body.finalAmount || body['final_amount'] || amount;
    const tipAmountRaw = body.tipAmount ?? body['tip_amount'];
    if (!Array.isArray(cartItems) || cartItems.length === 0) return bad('Chybí nebo neplatné cartItems');
    if (amount === undefined || amount === null) return bad('Chybí amount parametr');
    const sentToSumUp = typeof amount === 'number' ? amount : parseFloat(String(amount));

    const result = await recordSumUpPayment({
      userId,
      storeId,
      documentId,
      foreignTxId,
      txCode: txCode ?? null,
      amount: Number.isFinite(sentToSumUp) ? sentToSumUp : 0,
      cartItems,
      discount: body.discount || body['discount_info'] || null,
      discountAmount: body.discountAmount || body['discount_amount'] || 0,
      finalAmount: typeof finalAmount === 'number' ? finalAmount : undefined,
      customerName: body.customerName || body['customer_name'] || null,
      appTipAmount: typeof tipAmountRaw === 'number' && tipAmountRaw > 0 ? tipAmountRaw : 0,
      loyalty: body.loyalty,
      authUid: effectiveAuthUid,
      createdByUid: authUid,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof HttpError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error('❌ Chyba při zpracování SumUp callback:', error);
    return NextResponse.json({ error: 'Interní chyba serveru' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);

  // SumUp někdy volá callback jako GET s query parametry – přesměruj na /payment/success,
  // kde proběhne standardní tok uložení prodeje (POST sumup-callback).
  const status = url.searchParams.get('smp-status') || url.searchParams.get('status');
  if (status === 'success' || status === 'failed' || status === 'invalidstate') {
    const target = new URL(`${url.origin}/payment/${status === 'success' ? 'success' : 'fail'}`);
    url.searchParams.forEach((value, key) => target.searchParams.set(key, value));
    return NextResponse.redirect(target);
  }

  return NextResponse.json({
    success: true,
    message: 'Prodej se ukládá přes POST z aplikace po návratu na /payment/success.',
  });
}
