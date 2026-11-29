import Link from 'next/link';
import { Chip, EmptyState } from '@orbit/ui';
import { asSuperAdmin, companyPage, peoplePage, platformFeed, type CompanySort } from '@/activity/platform';
import { requireSuperAdminPage } from '../data';
import { shownEmail } from '@orbit/core/no-login';

export const dynamic = 'force-dynamic';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'No activity yet');
const ago = (iso: string | null) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
};
const TABS = [
  { id: 'companies', label: 'Companies' },
  { id: 'people', label: 'People' },
  { id: 'feed', label: 'Live feed' },
] as const;

/** Super Admin > Activity: every company and person, searchable, 50 at a time, and what is happening now. */
export default async function Activity({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; sort?: string; after?: string; page?: string; before?: string }> }) {
  const me = await requireSuperAdminPage();
  const f = await searchParams;
  const tab = TABS.find((t) => t.id === f.tab)?.id ?? 'companies';
  const sort: CompanySort = f.sort === 'recent' || f.sort === 'busy' ? f.sort : 'name';
  const link = (p: Record<string, string | undefined>) => `?${new URLSearchParams(Object.entries({ tab, q: f.q, ...p }).filter(([, v]) => v) as [string, string][])}`;
  const data = await asSuperAdmin(me.userId, async (tx) =>
    tab === 'companies'
      ? { kind: 'companies' as const, ...(await companyPage(tx, { q: f.q, sort, after: f.after, page: Number(f.page) || 1 })) }
      : tab === 'people'
        ? { kind: 'people' as const, ...(await peoplePage(tx, { q: f.q, after: f.after })) }
        : { kind: 'feed' as const, ...(await platformFeed(tx, { before: f.before, q: f.q })) },
  );
  return (
    <>
      <header className="o-top">
        <strong>Activity</strong>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>Activity</h1>
            <p>Search any company or person to see everything that happened. Type the first letters; similar spellings are found too.</p>
          </div>
        </div>
        <div className="o-row" style={{ gap: 6 }} role="tablist">
          {TABS.map((t) => (
            <Link key={t.id} role="tab" aria-selected={t.id === tab} className={`o-btn small${t.id === tab ? ' primary' : ''}`} href={`?tab=${t.id}`}>
              {t.label}
            </Link>
          ))}
        </div>
        <form className="o-panel o-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input type="hidden" name="tab" value={tab} />
          <input className="o-input" name="q" defaultValue={f.q} aria-label="Search" placeholder={tab === 'people' ? 'Name or email' : 'Company name'} style={{ flex: '2 1 240px', width: 'auto' }} autoFocus />
          {tab === 'companies' && (
            <select className="o-select" name="sort" defaultValue={sort} aria-label="Order" style={{ flex: '1 1 180px', width: 'auto' }}>
              <option value="name">By name</option>
              <option value="recent">Most recent activity</option>
              <option value="busy">Busiest this month</option>
            </select>
          )}
          <button className="o-btn primary" type="submit">
            Search
          </button>
        </form>

        {data.kind === 'companies' && (
          <div className="o-panel flush">
            <div className="o-row" style={{ justifyContent: 'space-between', padding: '12px 14px' }}>
              <strong>{data.total.toLocaleString('en-IN')} companies</strong>
            </div>
            {data.rows.length ? (
              <div className="o-scroll">
                <table className="o-table">
                  <thead>
                    <tr>
                      <th scope="col">Company</th>
                      <th scope="col">Stage</th>
                      <th scope="col" className="num">
                        People
                      </th>
                      <th scope="col" className="num">
                        Actions, 30 days
                      </th>
                      <th scope="col">Last activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <Link href={`/super-admin/activity/company/${c.id}`}>
                            <strong>{c.name}</strong>
                          </Link>
                        </td>
                        <td>
                          <Chip tone={c.status === 'suspended' ? 'bad' : c.stage === 'live' ? 'ok' : 'grey'}>{c.status === 'suspended' ? 'Suspended' : c.stage}</Chip>
                        </td>
                        <td className="num">{c.people}</td>
                        <td className="num">{c.month}</td>
                        <td title={when(c.lastAt)}>{ago(c.lastAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No company matches." />
            )}
          </div>
        )}

        {data.kind === 'people' && (
          <div className="o-panel flush">
            <div style={{ padding: '12px 14px' }}>
              <strong>{data.total.toLocaleString('en-IN')} people</strong>
            </div>
            {data.rows.length ? (
              <div className="o-scroll">
                <table className="o-table">
                  <thead>
                    <tr>
                      <th scope="col">Person</th>
                      <th scope="col">Companies</th>
                      <th scope="col">Last activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <Link href={`/super-admin/activity/person/${p.id}`}>
                            <strong>{p.name}</strong>
                          </Link>
                          {p.superAdmin && <Chip tone="steel">Super Admin</Chip>}
                          <div className="muted" style={{ fontSize: 12 }}>
                            {shownEmail(p.email)}
                          </div>
                        </td>
                        <td>
                          {p.companies ? `${p.companies}: ${p.companyNames}${p.companies > 3 ? '…' : ''}` : <span className="muted">None</span>}
                        </td>
                        <td title={when(p.lastAt)}>{ago(p.lastAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No one matches." />
            )}
          </div>
        )}

        {data.kind === 'feed' && (
          <div className="o-panel">
            {data.rows.length ? (
              data.rows.map((r) => (
                <div key={r.id} className="o-tl-line">
                  <time dateTime={r.at}>{new Date(r.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</time>
                  <div>
                    <Chip>{r.area}</Chip>
                  </div>
                  <div className="o-tl-what">
                    <div>
                      {r.label}
                      {r.details.length ? `: ${r.details.join('; ')}` : ''}
                    </div>
                    <div className="o-tl-meta">
                      <Link href={`/super-admin/activity/company/${r.companyId}`}>{r.company}</Link>
                      {' · '}
                      {r.who ?? 'SteelConnect360'} · {new Date(r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <EmptyState title="Nothing has happened yet." />
            )}
          </div>
        )}

        <div className="o-row" style={{ gap: 8 }}>
          {(f.after || (Number(f.page) || 1) > 1 || f.before) && (
            <Link className="o-btn" href={link({ sort: tab === 'companies' ? sort : undefined })}>
              Back to the start
            </Link>
          )}
          {data.next && (
            <Link
              className="o-btn primary"
              href={
                data.kind === 'feed'
                  ? link({ before: data.next as string })
                  : data.kind === 'people'
                    ? link({ after: data.next as string })
                    : link({ sort, ...(typeof data.next === 'object' && 'after' in data.next ? { after: data.next.after } : { page: String((data.next as { page: number }).page) }) })
              }
            >
              Next 50
            </Link>
          )}
        </div>
      </div>
    </>
  );
}
