import Link from 'next/link';
import { redirect } from 'next/navigation';
import { canSeeProjectCosts, projectCostReport } from '@orbit/core/costing';
import { getSession, query } from '@orbit/core/next';
import { DataTable, Icon, menuIcon } from '@orbit/ui';
import { inboxItems } from '@/inbox';
import { CostPanel } from '@/costing/CostPanel';
import { CompanyGlance } from '@/management/CompanyGlance';
import { PortalCards } from '@/management/PortalCards';
import { companyGlance } from '@/management/glance';
import { isManager, workspaceFor } from '@/management/workspaces';
import { listMessages } from '@/messages';
import { accessiblePortals } from '@/portal-access';
import { portalModules } from '@/portals';

export const dynamic = 'force-dynamic';

/** Management overview: what waits for me, latest messages, then a short summary per portal. */
export default async function Overview() {
  const s = await getSession();
  if (s.state !== 'ok' || !isManager(s.ctx)) redirect('/manage/messages');
  const d = await query(async (tx, ctx) => ({
    name: ctx.name.split(' ')[0],
    company: ctx.companyName,
    portals: await accessiblePortals(tx, ctx),
    // Tasks waiting in any portal the company has (not only Timesheet approvals).
    tasks: (await inboxItems(tx, ctx)).filter((i) => i.portal !== 'Messages'),
    inbox: await listMessages(tx, ctx, 'inbox'),
  }));
  const glance = await query(async (tx, ctx) => companyGlance(tx, ctx, d.portals));
  // GM and company admins: project costs right under the company glance.
  const costs = canSeeProjectCosts(s.ctx) ? await query((tx, ctx) => projectCostReport(tx, ctx)) : null;
  const unread = d.inbox.data.filter((m) => !m.readAt);
  const urgent = d.tasks.filter((t) => t.urgent).length;
  const late = glance.rows.reduce((n, r) => n + r.late, 0);
  const lateIn = glance.rows.find((r) => r.late > 0);
  const things = [d.tasks.length > 0, late > 0, unread.length > 0].filter(Boolean).length;
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: s.ctx.timezone });
  return (
    <>
      <header className="o-top">
        <strong>Overview</strong>
      </header>
      <div className="o-page">
        {/* Needs you today: the three things a manager acts on, each one click from the work. */}
        <section className="o-today" aria-label="Needs you today">
          <div className="o-today-hello">
            <span className="date">{today}</span>
            <h1>Hello, {d.name}</h1>
            <p>
              {things === 0
                ? `You are all caught up. ${d.company} at a glance below.`
                : `${things} ${things === 1 ? 'thing needs' : 'things need'} you today. ${d.company} at a glance below.`}
            </p>
          </div>
          <div className="o-today-list">
            <Link className={`o-today-item ${urgent || d.tasks.length ? 'hot' : 'clear'}`} href="/manage/approvals">
              <span className="n">{d.tasks.length}</span>
              <span className="t">Waiting for your approval</span>
              <span className="s">{d.tasks.length ? (urgent ? `${urgent} need action now` : 'Oldest first') : 'Nothing waiting'}</span>
              <span className="o-today-go">
                Open approvals <Icon name="right" size={14} />
              </span>
            </Link>
            <Link className={`o-today-item ${late ? 'hot' : 'clear'}`} href={lateIn ? `/manage/${lateIn.portal}` : '/manage'}>
              <span className="n">{late}</span>
              <span className="t">Past their date</span>
              <span className="s">{late ? `Most in ${lateIn?.name ?? 'one portal'}` : 'Everything on time'}</span>
              <span className="o-today-go">
                {late ? 'See what is late' : 'View portals'} <Icon name="right" size={14} />
              </span>
            </Link>
            <Link className={`o-today-item ${unread.length ? 'hot' : 'clear'}`} href="/manage/messages">
              <span className="n">{unread.length}</span>
              <span className="t">Unread messages</span>
              <span className="s">{unread.length ? `From ${unread[0].otherName}${unread.length > 1 ? ' and others' : ''}` : 'Inbox read'}</span>
              <span className="o-today-go">
                Open messages <Icon name="right" size={14} />
              </span>
            </Link>
          </div>
        </section>
        <PortalCards
          cards={d.portals
            .filter((p) => portalModules[p])
            .map((p) => {
              const name = portalModules[p].manifest.name;
              const mine = d.tasks.filter((t) => t.portal === name);
              return { portal: p, name, href: `/manage/${p}/activity`, waiting: mine.length, urgent: mine.filter((t) => t.urgent).length, glance: glance.rows.find((r) => r.portal === p) };
            })}
        />
        <CompanyGlance labels={glance.labels} rows={glance.rows} waiting={d.tasks.length} />
        {costs?.ready && <CostPanel report={costs} />}
        <div className="o-half">
          <div className="o-panel flush">
            <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
              <h2>Waiting for you {d.tasks.length ? <span className="o-badge">{d.tasks.length}</span> : null}</h2>
              <Link className="o-btn small" href="/manage/approvals">
                Open
              </Link>
            </div>
            <DataTable
              rows={d.tasks.slice(0, 5)}
              rowKey={(r) => r.id}
              empty={<span className="faint">Nothing waiting. You are up to date.</span>}
              columns={[
                { key: 'p', header: 'Portal', render: (r) => <span className="o-chip steel">{r.portal}</span> },
                { key: 't', header: 'Task', render: (r) => <Link href={r.href}>{r.title}</Link> },
                { key: 'o', header: '', render: (r) => (r.urgent ? <span className="o-chip hivis">Needs action</span> : null) },
              ]}
            />
          </div>
          <div className="o-panel flush">
            <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
              <h2>Messages {unread.length ? <span className="o-badge">{unread.length}</span> : null}</h2>
              <Link className="o-btn small" href="/manage/messages">
                Write
              </Link>
            </div>
            <DataTable
              rows={d.inbox.data.slice(0, 5)}
              rowKey={(r) => r.id}
              empty={<span className="faint">{d.inbox.ok ? 'No messages yet.' : 'Messages switch on after the latest database update.'}</span>}
              columns={[
                { key: 'f', header: 'From', render: (r) => (r.readAt ? r.otherName : <strong>{r.otherName}</strong>) },
                { key: 's', header: 'Subject', render: (r) => <>{r.kind === 'review' && <span className="o-chip warn">Review</span>} {r.subject}</> },
              ]}
            />
          </div>
        </div>
        {d.portals.map((p) => {
          const mod = workspaceFor(s.ctx).modules[p];
          if (!mod || !portalModules[p]) return null;
          const Headline = mod.overview ?? mod.headline;
          return (
            <section key={p} className="o-stack" style={{ gap: 12 }}>
              <div className="o-sec-title">
                <span className="o-sec-ico" aria-hidden>
                  <Icon name={menuIcon(portalModules[p].manifest.name)} size={16} />
                </span>
                <h2>{portalModules[p].manifest.name}</h2>
                <span className="rule" />
                <Link className="o-btn small" href={`/manage/${p}`}>
                  Open details
                </Link>
              </div>
              {Headline && <Headline />}
            </section>
          );
        })}
      </div>
    </>
  );
}
