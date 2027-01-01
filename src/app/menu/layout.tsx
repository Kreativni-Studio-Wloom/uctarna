import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import type { ReactNode } from 'react';
import '../globals.css';

const inter = Inter({ subsets: ['latin', 'latin-ext'] });

export const metadata: Metadata = {
  title: 'Objednávka a platba u stolu',
  description: 'Zaplaťte u stolu celý účet nebo svou část přímo z telefonu.',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,

  viewportFit: 'cover',
  themeColor: '#f9fafb',
};

/* Samostatné kořenové rozvržení pro hosty restaurace: bez Firebase a bez přihlášení. */
export default function GuestMenuLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="cs" className="h-full">
      <body
        className={`${inter.className} min-h-full bg-gray-50 text-gray-900 dark:bg-gray-950 dark:text-gray-100 antialiased selection:bg-brand-200`}
      >
        {children}
      </body>
    </html>
  );
}
