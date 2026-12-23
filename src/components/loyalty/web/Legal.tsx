import type { LegalSection } from '@/lib/loyalty/terms';

export function Legal({ title, updated, sections }: { title: string; updated: string; sections: LegalSection[] }) {
  return (
    <main className="cardpage"><div className="wrap"><article className="legal">
      <h1 style={{ fontSize: 'clamp(2rem,6vw,3rem)' }}>{title}</h1>
      <p className="mut">{updated}</p>
      {sections.map((s, i) => <section key={i}>{s.h ? <h2>{s.h}</h2> : null}{s.p.map((x, j) => <p key={j} style={{ whiteSpace: 'pre-line' }}>{x}</p>)}{s.li?.length ? <ul>{s.li.map((x, j) => <li key={j}>{x}</li>)}</ul> : null}</section>)}
    </article></div></main>
  );
}
