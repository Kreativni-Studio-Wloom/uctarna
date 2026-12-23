import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legalDocs';

export const dynamic = 'force-static';

const doc = getLegalDoc('vernostni-karty-ucet');

export const metadata: Metadata = {
  title: `${doc.title} | Účtárna`,
  description: 'Podmínky účtu držitele věrnostní karty a ochrana jeho osobních údajů.',
  alternates: { canonical: '/vernostni-karty-ucet' },
};

export default function CardsLegalPage() {
  return <LegalPage doc={doc} />;
}
