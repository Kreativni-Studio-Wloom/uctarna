import 'server-only';

export type AresResult =
  | { status: 'found'; companyName: string | null }
  | { status: 'not_found' }
  | { status: 'unavailable' };

/** Best-effort dotaz do ARES. `not_found` jen při jasném 404, jinak `unavailable`. */
export async function lookupAres(ico: string, timeoutMs = 5000): Promise<AresResult> {
  try {
    const res = await fetch(`https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/${ico}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    });
    if (res.status === 404) return { status: 'not_found' };
    if (!res.ok) return { status: 'unavailable' };
    const data = (await res.json()) as { obchodniJmeno?: unknown };
    return { status: 'found', companyName: typeof data.obchodniJmeno === 'string' ? data.obchodniJmeno : null };
  } catch {
    return { status: 'unavailable' };
  }
}
