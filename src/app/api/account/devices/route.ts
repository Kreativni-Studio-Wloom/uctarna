import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { HttpError } from '@/lib/eet/db';
import { errorReply, parseJson, reply } from '@/lib/eet/http';
import { rateLimit, sha256 } from '@/lib/loyalty/server/core';
import { welcomeVerifiedOwner } from '@/lib/accountWelcome';
import { securityNotice } from '@/lib/securityMail';

export const runtime = 'nodejs';
export const preferredRegion = 'fra1';
export const maxDuration = 30;

const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('record'), device: z.string().uuid() }),
  z.object({ action: z.literal('list'), device: z.string().uuid() }),
  z.object({ action: z.literal('revoke') }),
]);

// Do databáze ani do upozornění nevkládáme IP, celý User-Agent či libovolný text od klienta.
function label(ua: string) {
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  const browser = /Edg/.test(ua)
    ? 'Edge'
    : /Firefox|FxiOS/.test(ua)
      ? 'Firefox'
      : /Chrome|CriOS/.test(ua)
        ? 'Chrome'
        : /Safari/.test(ua)
          ? 'Safari'
          : 'Prohlížeč';
  return [browser, os].filter(Boolean).join(' · ');
}

export async function POST(request: Request) {
  try {
    const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
    const session = token && (await adminAuth.verifyIdToken(token, true).catch(() => null));
    if (!session) throw new HttpError(401, 'unauthorized', 'Přihlaste se znovu.');
    const { uid, auth_time, email, email_verified } = session;
    const input = await parseJson(request, body);
    const now = Date.now();
    if (input.action === 'revoke') {
      if (session.firebase.sign_in_provider !== 'password' || now / 1000 - auth_time > 300)
        throw new HttpError(403, 'reauth', 'Ověřte své heslo znovu.');
      await rateLimit('device-revoke:' + uid, 10, 3600);
      await adminAuth.revokeRefreshTokens(uid);
      return reply({ ok: true });
    }

    // ID prohlížeče je pouze popisek historie. Při autorizaci rozhoduje vždy token.
    const devices = adminDb.collection('accountDevices');
    const ref = devices.doc(sha256(uid + ':' + input.device));
    if (input.action === 'list') {
      const rows = await devices.where('uid', '==', uid).get();
      const items = rows.docs
        .filter((d) => d.data().expiresAt.toMillis() > now)
        .map((d) => ({
          label: d.data().label as string,
          signedIn: d.data().signedIn as number,
          current: d.id === ref.id,
        }))
        .sort((a, b) => b.signedIn - a.signedIn);
      return reply({ items: items.slice(0, 20) });
    }

    const signedIn = auth_time * 1000;
    const expiresAt = Timestamp.fromMillis(signedIn + 90 * 86400000);
    if (expiresAt.toMillis() <= now) return reply({ ok: true });
    const name = label(request.headers.get('user-agent') ?? '');
    await rateLimit('device-record:' + uid, 120, 600);
    const notify = await adminDb.runTransaction(async (tx) => {
      const previous = (await tx.get(ref)).data();
      if (previous && previous.signedIn > signedIn) return false;
      const isNew = !previous || previous.expiresAt.toMillis() <= now;
      const needsMail = isNew || !!previous?.pending;
      const send = needsMail && email_verified && email && (previous?.retryAt ?? 0) <= now;
      if (previous?.signedIn !== signedIn || send) {
        tx.set(ref, {
          uid,
          label: name,
          signedIn,
          expiresAt,
          pending: needsMail,
          retryAt: send ? now + 60_000 : (previous?.retryAt ?? 0),
        });
      }
      return !!send;
    });
    if (notify && email) {
      try {
        await rateLimit('device-notify:' + uid, 8, 3600);
        const when = new Date(signedIn).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' });
        await welcomeVerifiedOwner(uid, email);
        const delivered = await securityNotice(
          email,
          `Zaznamenali jsme přihlášení z nového prohlížeče (${name}) dne ${when} pražského času. Pokud přihlášení nepoznáváte, změňte si heslo, zkontrolujte přístupové klíče a odhlaste všechna zařízení v nastavení účtu.`,
        );
        if (!delivered) return reply({ retry: true }, 503);
        await ref.update({ pending: false });
      } catch {
        // Další načtení po vypršení rezervace může oznámení zkusit znovu.
        return reply({ retry: true }, 503);
      }
    }
    return reply({ ok: true });
  } catch (e) {
    return errorReply(e, 'account/devices');
  }
}
