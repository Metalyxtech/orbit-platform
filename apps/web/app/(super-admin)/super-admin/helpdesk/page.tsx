import Link from 'next/link';
import { Chip, EmptyState, Pager } from '@orbit/ui';
import { asSuperAdmin } from '@/activity/platform';
import { INBOX_VIEWS, PAGE, inboxCompanies, inboxCounts, inboxThreads, type InboxView } from '@/helpdesk/data';
import { requireSuperAdminPage } from '../data';

export const dynamic = 'force-dynamic';

const ago = (d: Date | string) => {
  const m = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
};
const when = (d: Date | string) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

type Search = { view?: string; by?: string; q?: string; company?: string; page?: string };

/**
 * Super Admin > Helpdesk: every company admin's questions. Grouped by company or as one list,
 * filtered (needs reply first), searchable by company or subject, 50 a page: works for 1 lakh companies.
 */
export default async function Helpdesk({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireSuperAdminPage();
  const f = await searchParams;
  const view: InboxView = INBOX_VIEWS.find((v) => v.id === f.view)?.id ?? 'needs';
  const by = f.company ? 'threads' : f.by === 'threads' ? 'threads' : 'company';
  const page = Math.max(1, Number(f.page) || 1);
  const q = (f.q ?? '').trim();

  let data;
  try {
    data = await asSuperAdmin(me.userId, async (tx) => ({
      counts: await inboxCounts(tx),
      list:
        by === 'company'
          ? { kind: 'company' as const, ...(await inboxCompanies(tx, { q, page, view })) }
          : { kind: 'threads' as const, ...(await inboxThreads(tx, { view, q, companyId: f.company, page })) },
    }));
  } catch (err) {
    if (!/help_threads/.test(String(err)) && (err as { cause?: { code?: string } })?.cause?.code !== '42P01') throw err;
    return (
      <div className="o-page">
        <h1>Helpdesk</h1>
        <div className="o-banner warn">The help desk tables are not in this database yet. Run migration 0051_helpdesk.</div>
      </div>
    );
  }
  const { counts, list } = data;
  const pages = Math.max(1, Math.ceil(list.total / PAGE));
  const params = { view, by: by === 'threads' ? 'threads' : undefined, q: q || undefined, company: f.company };
  const href = (p: Partial<Search>) => `?${new URLSearchParams(Object.entries({ ...params, page: undefined, ...p }).filter((e): e is [string, string] => !!e[1]))}`;
  const countOf: Record<InboxView, number> = { needs: counts.needs, waiting: counts.waiting, open: counts.open, closed: counts.closed, all: counts.open + counts.closed };
  const companyName = f.company && list.kind === 'threads' ? list.rows[0]?.company : undefined;

  return (
    <>
      <header className="o-top">
        <strong>Helpdesk</strong>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>Helpdesk</h1>
            <p>Questions from company admins. Needs reply shows the longest waiting first. Reply here; they see it in their Help chat.</p>
          </div>
        </div>

        <div className="o-kpis o-sa-kpis" aria-label="Helpdesk at a glance">
          <div className="o-kpi">
            <div className="v" style={counts.needs ? { color: 'var(--hivis)' } : undefined}>
              {counts.needs}
            </div>
            <div className="l">Need a reply</div>
          </div>
          <div className="o-kpi">
            <div className="v">{counts.unread}</div>
            <div className="l">Unread conversations</div>
          </div>
          <div className="o-kpi">
            <div className="v">{counts.waiting}</div>
            <div className="l">Waiting on customer</div>
          </div>
          <div className="o-kpi">
            <div className="v">{counts.closed}</div>
            <div className="l">Solved</div>
          </div>
        </div>

        <div className="o-row" style={{ gap: 6, flexWrap: 'wrap' }} role="tablist" aria-label="Show">
          {INBOX_VIEWS.map((v) => (
            <Link key={v.id} role="tab" aria-selected={v.id === view} className={`o-btn small${v.id === view ? ' primary' : ''}`} href={href({ view: v.id })}>
              {v.label} <span className="o-hd-count">{countOf[v.id]}</span>
            </Link>
          ))}
        </div>

        <form className="o-panel o-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input type="hidden" name="view" value={view} />
          {f.company && <input type="hidden" name="company" value={f.company} />}
          <input className="o-input" name="q" defaultValue={q} aria-label="Search" placeholder={by === 'company' ? 'Company name' : 'Company or subject'} style={{ flex: '2 1 240px', width: 'auto' }} />
          <select className="o-select" name="by" defaultValue={by === 'threads' ? 'threads' : ''} aria-label="Arrange" style={{ flex: '1 1 180px', width: 'auto' }} disabled={!!f.company}>
            <option value="">By company</option>
            <option value="threads">All conversations</option>
          </select>
          <button className="o-btn primary" type="submit">
            Search
          </button>
          {(q || f.company) && (
            <Link className="o-btn" href={`?view=${view}`}>
              Clear
            </Link>
          )}
        </form>

        {list.kind === 'company' && (
          <div className="o-panel flush">
            <div style={{ padding: '12px 14px' }}>
              <strong>{list.total.toLocaleString('en-IN')} {list.total === 1 ? 'company' : 'companies'}</strong>
              <span className="faint"> · those needing a reply first</span>
            </div>
            {list.rows.length ? (
              <div className="o-scroll">
                <table className="o-table">
                  <thead>
                    <tr>
                      <th scope="col">Company</th>
                      <th scope="col" className="num">
                        Need reply
                      </th>
                      <th scope="col" className="num">
                        Unread
                      </th>
                      <th scope="col" className="num">
                        Open
                      </th>
                      <th scope="col" className="num">
                        Conversations
                      </th>
                      <th scope="col">Last message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.rows.map((c) => (
                      <tr key={c.companyId} className={c.needs ? 'o-hd-needs' : undefined}>
                        <td>
                          <Link href={href({ company: c.companyId, q: undefined, by: undefined })}>
                            <strong>{c.company}</strong>
                          </Link>
                        </td>
                        <td className="num">{c.needs ? <Chip tone="hivis">{c.needs}</Chip> : <span className="faint">0</span>}</td>
                        <td className="num">{c.unread || <span className="faint">0</span>}</td>
                        <td className="num">{c.open}</td>
                        <td className="num">{c.threads}</td>
                        <td title={when(c.last)}>{ago(c.last)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title={q ? 'No company matches.' : 'Nothing here. All caught up.'} />
            )}
          </div>
        )}

        {list.kind === 'threads' && (
          <div className="o-panel flush">
            <div className="o-row" style={{ padding: '12px 14px', justifyContent: 'space-between' }}>
              <span>
                <strong>{list.total.toLocaleString('en-IN')} {list.total === 1 ? 'conversation' : 'conversations'}</strong>
                {companyName && (
                  <>
                    {' '}
                    from <strong>{companyName}</strong> ·{' '}
                    <Link href={`/super-admin/companies/${f.company}`}>Company page</Link>
                  </>
                )}
              </span>
              {f.company && (
                <Link className="o-btn small" href={href({ company: undefined })}>
                  All companies
                </Link>
              )}
            </div>
            {list.rows.length ? (
              <ul className="o-hd-inbox">
                {list.rows.map((t) => (
                  <li key={t.id}>
                    <Link href={`/super-admin/helpdesk/${t.id}`} className={`o-hd-item${t.supportUnread ? ' unread' : ''}`}>
                      <span className="o-hd-item-top">
                        <span className="o-hd-co">{t.company}</span>
                        <span className="faint" title={when(t.lastMessageAt)}>
                          {ago(t.lastMessageAt)}
                        </span>
                      </span>
                      <span className="o-hd-item-subj">
                        <strong>{t.subject}</strong>
                        {t.status === 'closed' ? (
                          <Chip tone="ok">Solved</Chip>
                        ) : t.lastFrom === 'company' ? (
                          <Chip tone="hivis">Needs reply</Chip>
                        ) : (
                          <Chip tone="steel">Waiting on customer</Chip>
                        )}
                        {t.supportUnread > 0 && <span className="o-hd-dot">{t.supportUnread}</span>}
                      </span>
                      <span className="o-hd-prev">
                        {t.lastFrom === 'support' ? 'You: ' : `${t.createdName}: `}
                        {t.lastPreview}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title={q ? 'No conversation matches.' : 'Nothing here. All caught up.'} />
            )}
          </div>
        )}
        <Pager page={Math.min(page, pages)} pages={pages} total={list.total} params={params} label={list.kind === 'company' ? 'companies' : 'conversations'} />
      </div>
    </>
  );
}
