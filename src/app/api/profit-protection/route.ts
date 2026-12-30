import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { adminDb } from '@/lib/firebase-admin';
import { HttpError } from '@/lib/eet/db';
import { resolveStoreAccess } from '@/lib/employees/server';
import { hashProfitPin, validProfitPin } from '@/lib/profit-pin';
import { verifyStorePin } from '@/lib/profit-pin-server';

export const runtime = 'nodejs';
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// Kontrola odvolaných tokenů stojí další síťový dotaz; čtení stavu (jen dvě hodnoty
// bez citlivých dat) ji nepotřebuje, změny a ověření PINu ano.
async function authenticate(request: Request, checkRevoked = true) {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return null;
  try { return await getAuth().verifyIdToken(token, checkRevoked); } catch { return null; }
}
function extractStoreParams(request: Request, body?: { storeId?: string; ownerUid?: string }) {
  const storeId = request.headers.get('x-store-id') || body?.storeId || '';
  const ownerUid = request.headers.get('x-store-owner') || body?.ownerUid || undefined;
  if (!storeId || !/^[A-Za-z0-9_-]{1,120}$/.test(storeId)) return null;
  return { storeId, ownerUid };
}

export async function GET(request: Request) {
  const user = await authenticate(request, false);
  if (!user) return reply({ error: 'Přihlaste se znovu.' }, 401);
  try {
    const params = extractStoreParams(request);
    if (!params) return reply({ error: 'Chybí provozovna.' }, 400);
    const access = await resolveStoreAccess(user.uid, params.storeId, params.ownerUid, {
      requireAny: ['reportsView', 'reportsProfit', 'catalogView', 'catalogManage'],
    });
    const ref = adminDb.collection('profitProtection').doc(`${access.ownerUid}_${params.storeId}`);
    const doc = await ref.get();
    return reply({ enabled: doc.data()?.enabled === true, hideProfit: doc.data()?.hideProfit === true });
  } catch (e) {
    if (e instanceof HttpError) return reply({ error: e.message, code: e.code }, e.status);
    return reply({ error: 'Ochranu zisku se nepodařilo načíst.' }, 503);
  }
}

export async function POST(request: Request) {
  const user = await authenticate(request);
  if (!user) return reply({ error: 'Přihlaste se znovu.' }, 401);
  try {
    const { action, pin, storeId, ownerUid } = await request.json();
    const params = extractStoreParams(request, { storeId, ownerUid });
    if (!params) return reply({ error: 'Chybí provozovna.' }, 400);
    if (!['verify', 'enable', 'disable', 'hide-enable', 'hide-disable'].includes(action) || (action === 'enable' && !validProfitPin(pin))) {
      return reply({ error: 'Zadejte čtyřmístný číselný PIN.' }, 400);
    }
    const access = await resolveStoreAccess(
      user.uid,
      params.storeId,
      params.ownerUid,
      action === 'verify' ? { requireAll: ['reportsProfit'] } : { ownerOnly: true }
    );
    const ref = adminDb.collection('profitProtection').doc(`${access.ownerUid}_${params.storeId}`);
    if (action === 'hide-enable' || action === 'hide-disable') {
      if (user.firebase.sign_in_provider !== 'password' || Date.now() / 1000 - user.auth_time > 60) return reply({ error: 'Nejprve znovu potvrďte heslo účtu.' }, 403);
      await ref.set({ hideProfit: action === 'hide-enable' }, { merge: true });
      return reply({ hideProfit: action === 'hide-enable' });
    }
    if (action !== 'verify') {
      // Správa vyžaduje čerstvé ověření účtu heslem, kontrolované na serveru.
      if (user.firebase.sign_in_provider !== 'password' || Date.now() / 1000 - user.auth_time > 60) {
        return reply({ error: 'Nejprve znovu potvrďte heslo účtu.' }, 403);
      }
      await ref.set(action === 'enable'
        ? { enabled: true, ...hashProfitPin(pin), attempts: 0, lockedUntil: 0 }
        : { enabled: false, salt: FieldValue.delete(), hash: FieldValue.delete(), attempts: 0, lockedUntil: 0 }, { merge: true });
      return reply({ enabled: action === 'enable' });
    }
    const result = await verifyStorePin(ref.id, pin);
    return reply(result, result.status ?? 200);
  } catch (e) {
    if (e instanceof HttpError) return reply({ error: e.message, code: e.code }, e.status);
    return reply({ error: 'Ověření se nepodařilo. Zkuste to znovu.' }, 503);
  }
}
