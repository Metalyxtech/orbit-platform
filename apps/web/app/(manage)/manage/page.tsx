import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { Icon } from '@orbit/ui';
import { inboxItems } from '@/inbox';
import { CompanyGlance } from '@/management/CompanyGlance';
import { MiniCards, PortalCards } from '@/management/PortalCards';
import { portalColor } from '@/management/glance';
import { companyGlance } from '@/management/glance';
import { isManager } from '@/management/workspaces';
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
              return { portal: p, name, href: `/manage/${p}/activity`, waiting: mine.length, urgent: mine.filter((t) => t.urgent).length, glance: glance.rows.find((r) => r.portal === p), tasks: [...mine].sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent)) };
            })}
        />
        <CompanyGlance labels={glance.labels} rows={glance.rows} waiting={d.tasks.length} />
        <div className="o-half">
          <section className="o-panel o-minipanel">
            <div className="o-panel-head">
              <h2>Waiting for you {d.tasks.length ? <span className="o-badge">{d.tasks.length}</span> : null}</h2>
              <Link className="o-btn small" href="/manage/approvals">
                All approvals
              </Link>
            </div>
            <MiniCards
              empty="Nothing waiting. You are up to date."
              items={d.tasks.slice(0, 6).map((t) => {
                const id = d.portals.find((p) => portalModules[p]?.manifest.name === t.portal);
                return { id: t.id, href: t.href, title: t.title, sub: t.detail, tag: t.portal, color: id ? portalColor(id) : undefined, hot: t.urgent };
              })}
            />
          </section>
          <section className="o-panel o-minipanel">
            <div className="o-panel-head">
              <h2>Messages {unread.length ? <span className="o-badge">{unread.length}</span> : null}</h2>
              <Link className="o-btn small" href="/manage/messages">
                Open inbox
              </Link>
            </div>
            <MiniCards
              empty={d.inbox.ok ? 'No messages yet.' : 'Messages switch on after the latest database update.'}
              items={d.inbox.data.slice(0, 6).map((m) => ({ id: m.id, href: '/manage/messages', title: m.subject, sub: m.otherName, tag: m.kind === 'review' ? 'Review' : m.readAt ? undefined : 'New', unread: !m.readAt }))}
            />
          </section>
        </div>
      </div>
    </>
  );
}
