import 'server-only';
import type { DecodedIdToken, UserRecord } from 'firebase-admin/auth';
import { HttpError } from '@/lib/eet/db';

// Přístupový klíč i obnova patří ke konkrétnímu nastavení druhého faktoru.
// Při jeho výměně nelze znovu použít starší potvrzení.
export function factorBinding(user: UserRecord) {
  const factors = user.multiFactor?.enrolledFactors ?? [];
  if (!factors.length) return null;
  if (factors.some((f) => !f.uid)) throw new HttpError(403, 'unknown_factor', 'Zkontrolujte druhý faktor.');
  return factors
    .map((f) => f.uid)
    .sort()
    .join(',');
}
export function checkRecent(session: DecodedIdToken, user: UserRecord) {
  const binding = factorBinding(user);
  if (
    session.uid !== user.uid ||
    !session.auth_time ||
    Date.now() / 1000 - session.auth_time > 300 ||
    session.firebase.sign_in_provider !== 'password' ||
    (binding &&
      (!session.firebase.sign_in_second_factor ||
        !user.multiFactor?.enrolledFactors.some((f) => f.uid === session.firebase.second_factor_identifier)))
  )
    throw new HttpError(403, 'reauth', 'Ověřte znovu heslo a případný druhý faktor.');
  return binding;
}
