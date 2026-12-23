import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legalDocs';

export const dynamic = 'force-static';

const doc = getLegalDoc('vernostni-karty-podminky');

export const metadata: Metadata = {
  title: `${doc.title} | Účtárna`,
  description: 'Podmínky věrnostních karet pro podniky, které používají Účtárnu.',
  alternates: { canonical: '/vernostni-karty-podminky' },
};

export default function CardsLegalPage() {
  return <LegalPage doc={doc} />;
}
