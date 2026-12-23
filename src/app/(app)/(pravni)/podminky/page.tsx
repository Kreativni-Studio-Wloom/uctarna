import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legalDocs';

export const dynamic = 'force-static';

const doc = getLegalDoc('podminky');

export const metadata: Metadata = {
  title: `${doc.title} | Účtárna`,
  description: 'Podmínky užívání služby Účtárna pro podnikatele: registrace, data, AI asistent, odpovědnost a změny podmínek.',
  alternates: { canonical: '/podminky' },
};

export default function PodminkyPage() {
  return <LegalPage doc={doc} />;
}
