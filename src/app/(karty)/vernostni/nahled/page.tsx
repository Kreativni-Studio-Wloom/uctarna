import { DraftPreview } from '@/components/loyalty/web/DraftPreview';
import { PRIVATE } from '@/lib/loyalty/server/page';

export const metadata = { title: 'Náhled', ...PRIVATE };

/** Rám živého náhledu v editoru. Sám nic nečte, vzhled mu posílá editor ze stejné adresy. */
export default function PreviewPage() {
  return <DraftPreview />;
}
