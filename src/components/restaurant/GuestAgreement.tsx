import { useState } from 'react';
import { QR_TERMS, sellerSchema, type Seller } from '@/lib/restaurant/guestLegal';
import type { GuestSettingsAdminResponse } from '@/lib/restaurant/guestTypes';

const labels: Record<keyof Seller, string> = {
  name: 'Obchodní firma nebo jméno podnikatele',
  ico: 'IČO',
  address: 'Adresa sídla včetně PSČ',
  register: 'Zápis v rejstříku včetně oddílu a vložky, pokud je máte',
  email: 'E-mail pro hosty',
  phone: 'Telefon pro hosty',
};

export function GuestAgreement({
  data,
  busy,
  save,
}: {
  data: GuestSettingsAdminResponse;
  busy: boolean;
  save: (patch: Record<string, unknown>, message: string) => Promise<void>;
}) {
  const saved = data.settings.agreement;
  const [values, set] = useState<Seller>(saved?.seller ?? data.sellerDraft);
  const [accepted, accept] = useState(false);
  const [editing, edit] = useState(!saved);
  const parsed = sellerSchema.safeParse(values);
  return (
    <section className="space-y-3 rounded-xl border border-gray-200 p-4 text-sm dark:border-gray-700">
      <h4 className="font-semibold">Provozovatel a podmínky QR</h4>
      {saved && (
        <p>
          {saved.seller.name} · IČO {saved.seller.ico} ·{' '}
          <a href="/restaurace-podminky" target="_blank" rel="noopener noreferrer" className="underline">
            Podmínky {saved.version}
          </a>{' '}
          přijaty {new Date(saved.at).toLocaleDateString('cs-CZ')}.{' '}
          <button type="button" className="font-semibold underline" onClick={() => edit(!editing)}>
            {editing ? 'Zavřít' : 'Upravit údaje'}
          </button>
        </p>
      )}
      {editing && (
        <>
          <p>
            Hosté uvidí tyto údaje po načtení kódu. Uveďte veřejný kontakt pro dotazy a reklamace. Změny platí
            jen pro tuto restauraci.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(Object.keys(labels) as (keyof Seller)[]).map((k) => (
              <label key={k} className="flex flex-col justify-end gap-1">
                {labels[k]}
                <input
                  className="min-w-0 rounded-lg border border-gray-300 bg-transparent p-2.5 text-base dark:border-gray-600"
                  type={k === 'email' ? 'email' : k === 'phone' ? 'tel' : 'text'}
                  value={values[k]}
                  onChange={(e) => set({ ...values, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          {!parsed.success && (
            <p className="text-xs text-gray-600 dark:text-gray-300">
              Doplňte nebo opravte {labels[parsed.error.issues[0].path[0] as keyof Seller].toLowerCase()}.
            </p>
          )}
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-5 w-5 shrink-0"
              checked={accepted}
              onChange={(e) => accept(e.target.checked)}
            />
            <span>
              Za restauraci souhlasím s{' '}
              <a
                className="font-semibold underline"
                href="/restaurace-podminky"
                target="_blank"
                rel="noopener noreferrer"
              >
                dodatkem k podmínkám a zpracování údajů
              </a>
              . Zkontroloval jsem údaje pro hosty. Vím, že každý s odkazem uvidí otevřené položky stolu.
            </span>
          </label>
          <button
            type="button"
            disabled={!accepted || !parsed.success || busy}
            className="rounded-xl bg-brand-700 px-4 py-3 font-semibold text-white disabled:opacity-50"
            onClick={async () => {
              await save(
                { seller: values, acceptQrTerms: QR_TERMS },
                'Údaje pro hosty a souhlas jsou uložené.',
              );
            }}
          >
            Uložit a potvrdit podmínky
          </button>
        </>
      )}
    </section>
  );
}
