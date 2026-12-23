import Link from 'next/link';
import { LegalFooter } from '@/components/legal/LegalFooter';

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-full flex flex-col bg-gray-50 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800">
      <header className="sticky top-0 z-10 border-b border-gray-200 dark:border-gray-700 bg-white/90 dark:bg-gray-900/90 backdrop-blur print:static print:border-0">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <Link href="/" className="text-lg font-bold text-gray-900 dark:text-white">
            Účtárna
          </Link>
          <Link href="/" className="text-sm font-medium text-brand-700 dark:text-brand-300 hover:underline underline-offset-2 print:hidden">
            Zpět do aplikace
          </Link>
        </div>
      </header>
      <main className="flex-1 px-4 py-8 sm:py-12">
        <div className="mx-auto max-w-4xl rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-8 sm:px-10 shadow-sm print:border-0 print:shadow-none print:p-0">
          {children}
        </div>
      </main>
      <LegalFooter className="px-4 pb-8" />
    </div>
  );
}
