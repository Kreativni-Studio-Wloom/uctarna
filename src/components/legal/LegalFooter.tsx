import Link from 'next/link';
import { LEGAL_FOOTER_LINKS, OPERATOR } from '@/lib/legal';

/** Patička s odkazy na právní dokumenty (přihlášení, Dashboard, právní stránky). */
export function LegalFooter({ className = '' }: { className?: string }) {
  return (
    <footer className={`text-xs text-gray-500 dark:text-gray-400 print:hidden ${className}`}>
      <nav aria-label="Právní informace" className="flex flex-wrap justify-center gap-x-4 gap-y-2">
        <a href="https://uctarna.eu/predstaveni" className="hover:underline">Představení Účtárny</a>
        {LEGAL_FOOTER_LINKS.map((l) => (
          <Link key={l.href} href={l.href} className="hover:text-brand-700 dark:hover:text-brand-300 hover:underline underline-offset-2">
            {l.label}
          </Link>
        ))}
      </nav>
      <p className="mt-2 text-center">
        © {new Date().getFullYear()} {OPERATOR.name}, IČO {OPERATOR.ico} ·{' '}
        <a href={`mailto:${OPERATOR.email}`} className="hover:underline underline-offset-2">
          {OPERATOR.email}
        </a>
      </p>
    </footer>
  );
}
