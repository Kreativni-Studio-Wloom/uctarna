import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legalDocs';

export const dynamic = 'force-static';

const doc = getLegalDoc('subzpracovatele');

export const metadata: Metadata = {
  title: `${doc.title} | Účtárna`,
  description: 'Seznam dalších zpracovatelů (subzpracovatelů), které Účtárna využívá.',
  alternates: { canonical: '/subzpracovatele' },
};

export default function SubzpracovatelePage() {
  return <LegalPage doc={doc} />;
}
