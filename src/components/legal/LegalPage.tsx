import Link from 'next/link';
import type { ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { LegalDoc } from '@/lib/legalDocs';
import { slugifyHeading } from '@/lib/legalDocs';

function textOf(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (typeof node === 'object' && 'props' in node) {
    return textOf((node as { props: { children?: ReactNode } }).props.children);
  }
  return '';
}

const linkClass =
  'text-brand-700 dark:text-brand-300 underline underline-offset-2 decoration-brand-300 dark:decoration-brand-700 hover:decoration-current';

const components: Components = {
  h2: ({ children }) => {
    const id = slugifyHeading(textOf(children));
    return (
      <h2 id={id} className="group scroll-mt-20 mt-10 mb-3 text-xl font-semibold text-gray-900 dark:text-white">
        {children}
        <a href={`#${id}`} aria-label="Odkaz na tento článek" className="ml-2 text-brand-400 opacity-0 group-hover:opacity-100 focus:opacity-100 print:hidden">
          #
        </a>
      </h2>
    );
  },
  h3: ({ children }) => (
    <h3 id={slugifyHeading(textOf(children))} className="scroll-mt-20 mt-6 mb-2 text-base font-semibold text-gray-900 dark:text-white">
      {children}
    </h3>
  ),
  p: ({ children }) => <p className="my-3 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="my-3 list-disc pl-6 space-y-1.5">{children}</ul>,
  ol: ({ children }) => <ol className="my-3 list-decimal pl-6 space-y-1.5">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-gray-900 dark:text-white">{children}</strong>,
  blockquote: ({ children }) => (
    <blockquote className="my-5 rounded-xl border-l-4 border-brand-500 bg-brand-50 dark:bg-brand-900/20 px-4 py-1 text-gray-800 dark:text-gray-200">
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div className="my-5 -mx-4 sm:mx-0 overflow-x-auto">
      <table className="min-w-full text-sm border-collapse">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="text-left font-semibold text-gray-900 dark:text-white border-b-2 border-gray-200 dark:border-gray-700 px-3 py-2 align-bottom">
      {children}
    </th>
  ),
  td: ({ children }) => <td className="border-b border-gray-200 dark:border-gray-700 px-3 py-2 align-top">{children}</td>,
  code: ({ children }) => (
    <code className="rounded bg-gray-100 dark:bg-gray-800 px-1 py-0.5 text-[0.85em] break-words">{children}</code>
  ),
  hr: () => <hr className="my-8 border-gray-200 dark:border-gray-700" />,
  a: ({ href = '', children }) => {
    if (href.startsWith('/') || href.startsWith('#')) {
      return (
        <Link href={href} className={linkClass}>
          {children}
        </Link>
      );
    }
    const external = /^https?:/.test(href);
    return (
      <a href={href} className={linkClass} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
        {children}
      </a>
    );
  },
};

interface LegalPageProps {
  doc: LegalDoc;
  /** Upozornění nad dokumentem (např. archivní znění). */
  notice?: ReactNode;
}

export function LegalPage({ doc, notice }: LegalPageProps) {
  const showToc = doc.headings.length >= 3;
  return (
    <article className="mx-auto max-w-prose">
      <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white">{doc.title}</h1>
      {notice && (
        <div className="mt-4 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          {notice}
        </div>
      )}
      {showToc && (
        <nav aria-label="Obsah dokumentu" className="mt-6 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 px-5 py-4 print:hidden">
          <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">Obsah</p>
          <ol className="space-y-1 text-sm">
            {doc.headings.map((h) => (
              <li key={h.id}>
                <a href={`#${h.id}`} className="text-gray-700 dark:text-gray-300 hover:text-brand-700 dark:hover:text-brand-300">
                  {h.text}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="mt-4 text-[15px] text-gray-700 dark:text-gray-300 break-words">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
          {doc.body}
        </ReactMarkdown>
      </div>
    </article>
  );
}
