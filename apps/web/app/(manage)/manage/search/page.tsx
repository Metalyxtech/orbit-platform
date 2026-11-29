import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { EmptyState } from '@orbit/ui';
import { canSearch } from '@/activity/access';
import { search, type HitKind } from '@/activity/search';

export const dynamic = 'force-dynamic';

const GROUP: Record<HitKind, string> = { person: 'People', project: 'Projects', job: 'Jobs (Sales enquiries and orders)', wo: 'Work orders', pr: 'Purchases' };

/** Search results, all kinds (up to 25 of each). The box in the menu gives the first few as you type. */
export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const s = await getSession();
  if (s.state !== 'ok' || !canSearch(s.ctx)) redirect('/manage');
  const q = ((await searchParams).q ?? '').trim();
  const hits = q ? await query((tx, ctx) => search(tx, ctx, q, 25)) : [];
  const kinds = (Object.keys(GROUP) as HitKind[]).filter((k) => hits.some((h) => h.kind === k));
  return (
    <>
      <header className="o-top">
        <strong>Search</strong>
      </header>
      <div className="o-page">
        <form className="o-row" style={{ gap: 8 }}>
          <input className="o-input" name="q" defaultValue={q} placeholder="Name, project, work order, PR or PO number" aria-label="Search" style={{ maxWidth: 480 }} autoFocus />
          <button className="o-btn primary" type="submit">
            Search
          </button>
        </form>
        {q && !hits.length && <EmptyState title={`Nothing matches “${q}”.`}>Try the first letters of a name, or a number like WO-1005.</EmptyState>}
        {kinds.map((k) => (
          <div key={k} className="o-panel">
            <h2 style={{ marginTop: 0 }}>{GROUP[k]}</h2>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 2 }}>
              {hits
                .filter((h) => h.kind === k)
                .map((h) => (
                  <li key={h.id}>
                    <Link href={h.href} style={{ display: 'flex', gap: 10, padding: '6px 0', flexWrap: 'wrap' }}>
                      <strong>{h.title}</strong>
                      <span className="muted">{h.sub}</span>
                    </Link>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </>
  );
}
