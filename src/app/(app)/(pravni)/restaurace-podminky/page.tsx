import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legalDocs';

export const dynamic = 'force-static';

const doc = getLegalDoc('restaurace-podminky');

export const metadata: Metadata = {
  title: `${doc.title} | Účtárna`,
  description: 'Dodatek pro restaurace s QR platbami.',
  alternates: { canonical: '/restaurace-podminky' },
};

export default function RestaurantLegalPage() {
  return <LegalPage doc={doc} />;
}
