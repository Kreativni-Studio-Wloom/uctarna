import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legalDocs';

export const dynamic = 'force-static';

const doc = getLegalDoc('ochrana-osobnich-udaju');

export const metadata: Metadata = {
  title: `${doc.title} | Účtárna`,
  description: 'Jak Účtárna zpracovává osobní údaje uživatelů, komu je předává, jak dlouho je uchovává a jaká máte práva.',
  alternates: { canonical: '/ochrana-osobnich-udaju' },
};

export default function OchranaOsobnichUdajuPage() {
  return <LegalPage doc={doc} />;
}
