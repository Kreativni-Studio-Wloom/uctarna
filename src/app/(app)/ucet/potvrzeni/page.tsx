import type { Metadata } from 'next';
import Confirm from './Confirm';

export const metadata: Metadata = {
  title: 'Potvrzení změny účtu | Účtárna',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function Page() {
  return <Confirm />;
}
