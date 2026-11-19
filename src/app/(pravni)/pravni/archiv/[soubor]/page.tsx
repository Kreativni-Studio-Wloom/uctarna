import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LegalPage } from '@/components/legal/LegalPage';
import { getArchivedDoc, listArchivedDocs } from '@/lib/legalDocs';

export const dynamic = 'force-static';
export const dynamicParams = false;

type Params = { soubor: string };

export function generateStaticParams(): Params[] {
  return listArchivedDocs().map((d) => ({ soubor: d.file }));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { soubor } = await params;
  const doc = getArchivedDoc(soubor);
  if (!doc) return {};
  return {
    title: `${doc.title} (verze ${doc.version ?? '?'}, archiv) | Účtárna`,
    robots: { index: false },
  };
}

export default async function ArchivedLegalDocPage({ params }: { params: Promise<Params> }) {
  const { soubor } = await params;
  const doc = getArchivedDoc(soubor);
  if (!doc) notFound();
  return (
    <LegalPage
      doc={doc}
      notice={
        <>
          Toto je <strong>archivní znění</strong> (verze {doc.version ?? 'neuvedena'}), které již neplatí.{' '}
          <Link href={`/${doc.slug}`} className="underline underline-offset-2">
            Aktuální znění
          </Link>{' '}
          · <Link href="/pravni/archiv" className="underline underline-offset-2">Všechny verze</Link>
        </>
      }
    />
  );
}
