import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentLanguage, getSession, query } from '@orbit/core/next';
import { DataTable, EmptyState, Icon } from '@orbit/ui';
import { ActivityBoard, AdminBoard } from '@/home/ActivityBoard';
import { myDashboard } from '@/home/activities';
import { navLabel } from '@/i18n/nav';

export const dynamic = 'force-dynamic';

/** My dashboard (every role): what waits for me, then a card per portal with a small card for each thing I can do there. */
export default async function MyDashboardPage() {
  const s = await getSession();
  if (s.state !== 'ok') redirect('/');
  const d = await query((tx, ctx) => myDashboard(tx, ctx));
  const tr = navLabel((await currentLanguage()).lang);
  const urgent = d.tasks.filter((t) => t.urgent).length;
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: s.ctx.timezone });
  const first = d.tasks[0];
  return (
    <>
      <header className="o-top">
        <strong>My dashboard</strong>
      </header>
      <div className="o-page">
        <section className="o-today" aria-label="Today">
          <div className="o-today-hello">
            <span className="date">{today}</span>
            <h1>Hello, {d.name}</h1>
            <p>
              {d.roleName} at {s.ctx.companyName}. {d.tasks.length ? `${d.tasks.length} ${d.tasks.length === 1 ? 'thing waits' : 'things wait'} for you.` : 'You are all caught up.'}
            </p>
          </div>
          <div className="o-today-list">
            <Link className={`o-today-item ${d.tasks.length ? 'hot' : 'clear'}`} href={first?.href ?? '#my-work'}>
              <span className="n">{d.tasks.length}</span>
              <span className="t">Waiting for you</span>
              <span className="s">{d.tasks.length ? (urgent ? `${urgent} need action now` : `Next: ${first.title}`) : 'Nothing waiting'}</span>
              <span className="o-today-go">
                {d.tasks.length ? 'Open the first one' : 'See your portals'} <Icon name="right" size={14} />
              </span>
            </Link>
            <Link className={`o-today-item ${d.unread ? 'hot' : 'clear'}`} href="/manage/messages">
              <span className="n">{d.unread}</span>
              <span className="t">Unread messages</span>
              <span className="s">{d.unread ? 'From your team and admins' : 'Inbox read'}</span>
              <span className="o-today-go">
                Open messages <Icon name="right" size={14} />
              </span>
            </Link>
            <a className="o-today-item clear" href="#my-work">
              <span className="n">{d.boards.length}</span>
              <span className="t">{d.boards.length === 1 ? 'Portal' : 'Portals'} you work in</span>
              <span className="s">{d.boards.map((b) => b.name).join(', ') || 'None yet'}</span>
              <span className="o-today-go">
                Your activities <Icon name="right" size={14} />
              </span>
            </a>
          </div>
        </section>

        {d.tasks.length > 0 && (
          <div className="o-panel flush">
            <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
              <h2>
                Waiting for you <span className="o-badge">{d.tasks.length}</span>
              </h2>
            </div>
            <DataTable
              rows={d.tasks.slice(0, 8)}
              rowKey={(r) => r.id}
              columns={[
                { key: 'p', header: 'Portal', render: (r) => <span className="o-chip steel">{r.portal}</span> },
                { key: 't', header: 'Task', render: (r) => <Link href={r.href}>{r.title}</Link> },
                { key: 'd', header: 'Detail', render: (r) => <span className="faint">{r.detail}</span> },
                { key: 'u', header: '', render: (r) => (r.urgent ? <span className="o-chip hivis">Needs action</span> : null) },
              ]}
            />
          </div>
        )}

        <div id="my-work" className="o-sec-title">
          <h2>Your activities</h2>
          <span className="rule" />
          <span className="faint" style={{ fontSize: 12 }}>
            Everything you can do, by portal
          </span>
        </div>
        {d.boards.length === 0 && <EmptyState title="No portals yet.">Ask your company admin to give you a portal.</EmptyState>}
        {d.boards.map((b) => (
          <ActivityBoard key={b.id} board={b} tr={tr} />
        ))}
        <AdminBoard groups={d.admin} />
      </div>
    </>
  );
}
