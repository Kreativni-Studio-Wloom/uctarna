import type { Metadata } from 'next';
import Link from 'next/link';
import { getLegalDoc, LEGAL_DOC_SLUGS, listArchivedDocs } from '@/lib/legalDocs';

export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'Archiv verzí právních dokumentů | Účtárna',
  description: 'Aktuální i předchozí znění podmínek užívání, zásad ochrany osobních údajů a dalších dokumentů Účtárny.',
  alternates: { canonical: '/pravni/archiv' },
};

export default function LegalArchivePage() {
  const current = LEGAL_DOC_SLUGS.map((slug) => getLegalDoc(slug));
  const archived = listArchivedDocs();
  return (
    <div className="mx-auto max-w-prose text-[15px] text-gray-700 dark:text-gray-300">
      <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white">Archiv verzí</h1>
      <p className="mt-4 leading-relaxed">
        Každé znění právních dokumentů Účtárny zůstává dostupné, abyste si mohli ověřit, jaké podmínky platily v určitém období.
      </p>

      <h2 className="mt-8 mb-3 text-xl font-semibold text-gray-900 dark:text-white">Aktuální znění</h2>
      <ul className="space-y-2">
        {current.map((d) => (
          <li key={d.slug}>
            <Link href={`/${d.slug}`} className="text-brand-700 dark:text-brand-300 underline underline-offset-2">
              {d.title}
            </Link>
            {d.version && <span className="text-gray-500 dark:text-gray-400"> · verze {d.version}</span>}
          </li>
        ))}
      </ul>

      <h2 className="mt-8 mb-3 text-xl font-semibold text-gray-900 dark:text-white">Předchozí znění</h2>
      {archived.length === 0 ? (
        <p className="leading-relaxed">Zatím žádná. Verze 1.0 je první zveřejněné znění všech dokumentů.</p>
      ) : (
        <ul className="space-y-2">
          {archived.map((d) => (
            <li key={d.file}>
              <Link href={`/pravni/archiv/${d.file}`} className="text-brand-700 dark:text-brand-300 underline underline-offset-2">
                {d.title}
              </Link>
              <span className="text-gray-500 dark:text-gray-400"> · verze {d.version}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
