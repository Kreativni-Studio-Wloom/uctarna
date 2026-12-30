import 'server-only';
import { adminDb } from '@/lib/firebase-admin';
import { welcomeEmail } from './legalEmails';
import { sendServiceEmail } from './mailer';

// Souhlas a potvrzení adresy mohou doběhnout v libovolném pořadí.
// Rezervace brání dvojímu odeslání a údaje o firmě odejdou jen na potvrzenou adresu.
export async function welcomeVerifiedOwner(uid: string, email: string) {
  const ref = adminDb.collection('legalConsents').doc(uid);
  try {
    const consent = await adminDb.runTransaction(async (tx) => {
      const d = (await tx.get(ref)).data();
      if (!d?.welcomePending || d.email !== email || !d.acceptedAt) return null;
      tx.update(ref, { welcomePending: false });
      return { ico: d.ico, companyName: d.companyName ?? null, acceptedAt: d.acceptedAt.toDate() };
    });
    if (!consent) return false;
    try {
      await sendServiceEmail({ to: email, ...welcomeEmail(consent) });
      return true;
    } catch {
      await ref.update({ welcomePending: true });
      console.error('welcome_mail_not_delivered');
      return false;
    }
  } catch {
    console.error('welcome_mail_unavailable');
    return false;
  }
}
