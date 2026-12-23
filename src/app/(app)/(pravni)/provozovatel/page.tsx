import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legalDocs';

export const dynamic = 'force-static';

const doc = getLegalDoc('provozovatel');

export const metadata: Metadata = {
  title: `${doc.title} | Účtárna`,
  description: 'Identifikace a kontakt provozovatele pokladní aplikace Účtárna.',
  alternates: { canonical: '/provozovatel' },
};

export default function ProvozovatelPage() {
  return <LegalPage doc={doc} />;
}
