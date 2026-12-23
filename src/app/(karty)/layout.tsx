import './pisma.css';
import './karty.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { WebProvider } from '@/components/loyalty/web/ctx';
import { CardWorker } from '@/components/loyalty/web/sw';
import { LOYALTY_URL } from '@/lib/loyalty/config';
import { ctx } from '@/lib/loyalty/server/page';

/* Stránky zákazníků. Vlastní kořenové rozvržení: bez Firebase, bez přihlášení firmy, bez stylů pokladny. */

export async function generateMetadata(): Promise<Metadata> {
  const { base } = await ctx();
  return {
    metadataBase: new URL(process.env.LOYALTY_BASE_URL || LOYALTY_URL), title: 'Věrnostní karty', description: 'Všechny věrnostní karty v telefonu. Jeden účet pro všechny obchody.',
    manifest: `${base}/manifest.webmanifest`, icons: { icon: '/api/loyalty/image/icon?size=192', apple: '/api/loyalty/image/icon?size=180' }, formatDetection: { telephone: false }, appleWebApp: { capable: true, title: 'Věrnostní karty' },
    openGraph: { images: [{ url: '/api/loyalty/image/og', width: 1200, height: 630 }] },
  };
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default async function CardsLayout({ children }: { children: ReactNode }) {
  const { base, lang } = await ctx();
  return (
    <html lang={lang}>
      <body><WebProvider base={base} lang={lang}>{children}</WebProvider><CardWorker base={base} /></body>
    </html>
  );
}
