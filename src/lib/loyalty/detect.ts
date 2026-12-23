/*
 * Rychlé rozlišení věrnostní karty od zboží. Je v základním balíku pokladny, proto bez závislostí;
 * plné ověření kódu (kontrolní číslice, tvar QR) se načítá až s modulem karet.
 */
export function looksLikeLoyaltyCode(raw: string): boolean {
  const s = raw.trim();
  return /^29\d{11}$/.test(s.replace(/[\s-]/g, '')) || /^UC[TD][A-Z]{22,}$/i.test(s.replace(/[^0-9A-Za-z]/g, '')) || /vernostni/i.test(s);
}
