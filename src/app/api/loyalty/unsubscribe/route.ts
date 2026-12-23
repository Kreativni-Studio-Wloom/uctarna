import { verifySign } from '@/lib/loyalty/server/core';
import { setMarketing } from '@/lib/loyalty/server/customers';
import { getProgram } from '@/lib/loyalty/server/programs';

export const runtime = 'nodejs';

/** POST z poštovního klienta (List-Unsubscribe-Post, RFC 8058): odhlášení bez otevření stránky. */
export async function POST(request: Request) {
  const q = new URL(request.url).searchParams;
  const p = q.get('p') ?? '', c = q.get('c') ?? '';
  if (!verifySign('unsub', `${p}:${c}`, q.get('s') ?? '')) return new Response('Bad link', { status: 400 });
  const program = await getProgram(p);
  if (program) await setMarketing(program, c, false, 'odhlášení z e-mailu');
  return new Response('OK');
}
