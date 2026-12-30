import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { errorReply, reply } from '@/lib/eet/http';
import { exportAccountJson } from '@/lib/accountData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'fra1';
export const maxDuration = 60;

/** GET /api/account/export – data účtu jako JSON ke stažení (bez tajných údajů EET). */
export async function GET(request: Request) {
  let uid: string;
  try {
    const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
    const session = token && await adminAuth.verifyIdToken(token, true).catch(() => null);
    if (!session) return reply({ error: 'Přihlaste se znovu.' }, 401);
    uid = session.uid;
  } catch (e) {
    return errorReply(e, 'account/export');
  }

  try {
    const u = await adminAuth.getUser(uid);
    const account = {
      uid,
      email: u.email ?? null,
      displayName: u.displayName ?? null,
      createdAt: u.metadata.creationTime,
      lastSignInAt: u.metadata.lastSignInTime,
    };
    const gen = exportAccountJson(adminDb, uid, account);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { value, done } = await gen.next();
          if (done) controller.close();
          else controller.enqueue(encoder.encode(value));
        } catch (err) {
          console.error('account/export:', err);
          controller.error(err);
        }
      },
      async cancel() {
        await gen.return(undefined);
      },
    });
    const date = new Date().toISOString().slice(0, 10);
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="uctarna-export-${date}.json"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    return errorReply(e, 'account/export');
  }
}
