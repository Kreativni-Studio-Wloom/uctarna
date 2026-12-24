/*
 * Ověření e-mailu účtu podniku. Nové účty se bez potvrzení do aplikace nedostanou. Účty založené
 * dřív fungují dál (pokladna v provozu se nesmí zamknout), potvrzení chtějí jen u nové prodejny.
 */

/** Od kdy je potvrzení e-mailu povinné hned po registraci. */
export const VERIFICATION_REQUIRED_SINCE = Date.parse('2026-12-24T12:00:00Z');

/** `creationTime` z Firebase Auth. Bez data (nemělo by nastat) se účet nezamyká. */
export function mustVerifyEmail(emailVerified: boolean, creationTime: string | undefined): boolean {
  if (emailVerified || !creationTime) return false;
  const created = Date.parse(creationTime);
  return Number.isFinite(created) && created >= VERIFICATION_REQUIRED_SINCE;
}
