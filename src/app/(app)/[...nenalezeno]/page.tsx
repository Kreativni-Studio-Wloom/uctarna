import { notFound } from 'next/navigation';

/** Aplikace má dvě kořenová rozvržení (pokladna a věrnostní karty), neznámé adresy proto chytáme tady. */
export default function UnknownPage() {
  notFound();
}
