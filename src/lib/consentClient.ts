import { authHeaders } from '@/lib/authHeaders';

/*
 * Klientská část souhlasu s podmínkami. Registrace spustí zápis souhlasu hned po založení
 * účtu; TermsGate na něj počká (`pendingConsent`), aby modal zbytečně neproblikl.
 */

let pendingConsent: Promise<void> | null = null;

export function getPendingConsent(): Promise<void> | null {
  return pendingConsent;
}

export async function submitConsent(ico: string, source: 'registration' | 'update'): Promise<void> {
  const run = (async () => {
    const res = await fetch('/api/account/consent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
      body: JSON.stringify({ ico, accept: true, source }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Souhlas se nepodařilo uložit. Zkuste to prosím znovu.');
    }
  })();
  pendingConsent = run.catch(() => {});
  try {
    await run;
  } finally {
    pendingConsent = null;
  }
}
