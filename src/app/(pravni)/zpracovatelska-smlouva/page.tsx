import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legalDocs';

export const dynamic = 'force-static';

const doc = getLegalDoc('zpracovatelska-smlouva');

export const metadata: Metadata = {
  title: `${doc.title} | Účtárna`,
  description: 'Smlouva o zpracování osobních údajů podle čl. 28 GDPR mezi uživatelem Účtárny a provozovatelem.',
  alternates: { canonical: '/zpracovatelska-smlouva' },
};

export default function ZpracovatelskaSmlouvaPage() {
  return <LegalPage doc={doc} />;
}
