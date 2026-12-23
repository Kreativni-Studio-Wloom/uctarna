'use client';

import { useRouter } from 'next/navigation';
import { setLangCookie } from './ctx';

export function LangSwitch({ lang }: { lang: 'cs' | 'en' }) {
  const router = useRouter();
  const other = lang === 'cs' ? 'en' : 'cs';
  return <button type="button" className="lang" lang={other} aria-label={other === 'en' ? 'Switch to English' : 'Přepnout do češtiny'} onClick={() => { setLangCookie(other); router.refresh(); }}>{other.toUpperCase()}</button>;
}
