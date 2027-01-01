import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legalDocs';

export const dynamic = 'force-static';

const doc = getLegalDoc('restaurace-host');

export const metadata: Metadata = {
  title: `${doc.title} | Účtárna`,
  description: 'Podmínky objednávek u stolu a informace pro hosty.',
  alternates: { canonical: '/restaurace-host' },
};

export default function RestaurantLegalPage() {
  return <LegalPage doc={doc} />;
}
