import 'server-only';
import { adminDb } from '@/lib/firebase-admin';
import { matchesProfitPin } from '@/lib/profit-pin';

/** Ověří PIN prodejny. Počítadlo pokusů je sdílené mezi zařízeními; transakce brání souběžnému hádání. */
export async function verifyStorePin(docId: string, pin: string): Promise<{ ok?: boolean; unset?: boolean; error?: string; status?: number }> {
  const ref = adminDb.collection('profitProtection').doc(docId);
  return adminDb.runTransaction(async (transaction) => {
    const data = (await transaction.get(ref)).data();
    if (!data?.enabled) return { ok: true, unset: true };
    if (data.lockedUntil > Date.now()) return { error: 'Příliš mnoho pokusů. Zkuste to za 5 minut.', status: 429 };
    // Prázdný PIN je jen dotaz, zda je potřeba; nepočítá se jako pokus.
    if (!pin) return { error: 'Zadejte PIN.', status: 403 };
    if (matchesProfitPin(pin, data.salt, data.hash)) {
      transaction.update(ref, { attempts: 0, lockedUntil: 0 });
      return { ok: true };
    }
    const attempts = (data.attempts || 0) + 1;
    transaction.update(ref, { attempts: attempts >= 5 ? 0 : attempts, lockedUntil: attempts >= 5 ? Date.now() + 300_000 : 0 });
    return { error: attempts >= 5 ? 'Příliš mnoho pokusů. Zkuste to za 5 minut.' : 'Nesprávný PIN.', status: attempts >= 5 ? 429 : 403 };
  });
}
