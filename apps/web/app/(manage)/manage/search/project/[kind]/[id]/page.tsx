import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getSession, query } from '@orbit/core/next';
import { memberships, procRequests, prodWorkOrders, projectTeamMembers, projectTeams, salesOrders, timesheetEntries, timesheets, users, type Tx } from '@orbit/db';
import { Chip } from '@orbit/ui';
import { canSearch, reachOf, type Reach } from '@/activity/access';
import { isProjectKind, loadProject, type ProjectInfo } from '@/activity/projects';
import { AREAS, timeline } from '@/activity/timeline';
import { TimelineFilters, TimelineView } from '@/activity/TimelineView';

export const dynamic = 'force-dynamic';
const PAGE = 100;

/** May this project manager open it? (The GM and admins may open everything.) */
async function allowed(tx: Tx, companyId: string, reach: Reach, me: string, p: ProjectInfo) {
  if (reach.all) return true;
  if (p.kind === 'project') return reach.projects.has(p.id);
  if (p.kind === 'job') {
    const orders = await tx.select({ id: salesOrders.id }).from(salesOrders).where(and(eq(salesOrders.companyId, companyId), eq(salesOrders.enquiryId, p.id)));
    return orders.some((o) => reach.orders.has(o.id));
  }
  if (p.kind === 'wo') {
    const [w] = await tx.select({ order: prodWorkOrders.salesOrderId }).from(prodWorkOrders).where(eq(prodWorkOrders.id, p.id));
    return !!w?.order && reach.orders.has(w.order);
  }
  const [r] = await tx.select({ by: procRequests.requesterId, order: sql<string | null>`${procRequests.header}->>'_order'` }).from(procRequests).where(eq(procRequests.id, p.id));
  return r?.by === me || (!!r?.order && reach.orders.has(r.order));
}

/** The project team (Management > Project teams) for a job's orders or a company project. */
async function teamOf(tx: Tx, companyId: string, p: ProjectInfo) {
  const orderIds = p.kind === 'job' ? (await tx.select({ id: salesOrders.id }).from(salesOrders).where(and(eq(salesOrders.companyId, companyId), eq(salesOrders.enquiryId, p.id)))).map((o) => o.id) : [];
  const cond = p.kind === 'project' ? eq(projectTeams.projectId, p.id) : orderIds.length ? inArray(projectTeams.salesOrderId, orderIds) : null;
  if (!cond) return [];
  return tx
    .selectDistinct({ id: memberships.id, name: users.name, title: memberships.title })
    .from(projectTeams)
    .innerJoin(projectTeamMembers, eq(projectTeamMembers.teamId, projectTeams.id))
    .innerJoin(memberships, eq(memberships.id, projectTeamMembers.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(projectTeams.companyId, companyId), cond));
}

/** Hours booked on a company project, per person (latest timesheet revision). */
async function hoursOf(tx: Tx, companyId: string, projectId: string) {
  return tx
    .select({ id: memberships.id, name: users.name, hours: sql<number>`sum(${timesheetEntries.hours})::float`, last: sql<string>`max(${timesheetEntries.workDate})` })
    .from(timesheetEntries)
    .innerJoin(timesheets, eq(timesheets.id, timesheetEntries.timesheetId))
    .innerJoin(memberships, eq(memberships.id, timesheets.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(timesheetEntries.companyId, companyId), eq(timesheetEntries.projectId, projectId), sql`${timesheets.status} <> 'draft'`))
    .groupBy(memberships.id, users.name)
    .orderBy(desc(sql`sum(${timesheetEntries.hours})`))
    .limit(200);
}

const KIND_NAME = { job: 'Job', project: 'Project', wo: 'Work order', pr: 'Purchase' } as const;

/** A project, job, work order or purchase: what is linked to it, who works on it, and its full history. */
export default async function Project({ params, searchParams }: { params: Promise<{ kind: string; id: string }>; searchParams: Promise<{ before?: string; area?: string; only?: string }> }) {
  const s = await getSession();
  if (s.state !== 'ok' || !canSearch(s.ctx)) redirect('/manage');
  const p0 = await params;
  const id = z.uuid().safeParse(p0.id);
  if (!id.success || !isProjectKind(p0.kind)) notFound();
  const kind = p0.kind;
  const f = await searchParams;
  const before = f.before && !Number.isNaN(Date.parse(f.before)) ? new Date(f.before) : undefined;
  const only = f.only === 'files' || f.only === 'decisions' ? f.only : undefined;
  const area = AREAS.includes(f.area ?? '') ? f.area : undefined;
  const d = await query(async (tx, ctx) => {
    const p = await loadProject(tx, ctx.companyId, kind, id.data);
    if (!p || !(await allowed(tx, ctx.companyId, await reachOf(tx, ctx), ctx.membershipId, p))) return null;
    return {
      p,
      team: await teamOf(tx, ctx.companyId, p),
      hours: p.timesheetProjectId ? await hoursOf(tx, ctx.companyId, p.timesheetProjectId) : [],
      page: await timeline(tx, { companyId: ctx.companyId, ids: p.ids, before, limit: PAGE }, { area, only }),
      tz: ctx.timezone,
    };
  });
  if (!d) notFound();
  const { p } = d;
  const base = `/manage/search/project/${kind}/${id.data}`;
  const keep = { ...(area ? { area } : {}), ...(only ? { only } : {}) };
  return (
    <>
      <header className="o-top">
        <span className="o-crumbs">
          <Link href="/manage/search">Search</Link> / <strong>{p.ref}</strong>
        </span>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>
              {p.title} <span className="muted" style={{ fontWeight: 400 }}>{p.ref}</span>
            </h1>
            <p>
              {KIND_NAME[kind]} · {p.facts.map((x) => `${x.label}: ${x.value}`).join(' · ')}
            </p>
          </div>
        </div>
        <div className="o-split">
          <div className="o-panel">
            <h2 style={{ marginTop: 0 }}>Linked records ({p.links.length})</h2>
            {p.links.length ? (
              <div className="o-scroll">
                <table className="o-table">
                  <tbody>
                    {p.links.map((l) => (
                      <tr key={l.href}>
                        <td>{l.label}</td>
                        <td>
                          <Link href={l.href}>{l.ref}</Link>
                        </td>
                        <td>{l.status && <Chip>{l.status}</Chip>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">Nothing linked yet.</p>
            )}
          </div>
          <div className="o-panel">
            <h2 style={{ marginTop: 0 }}>{d.hours.length ? 'Hours booked' : 'Project team'}</h2>
            {d.hours.length ? (
              <table className="o-table">
                <tbody>
                  {d.hours.map((h) => (
                    <tr key={h.id}>
                      <td>
                        <Link href={`/manage/search/person/${h.id}`}>{h.name}</Link>
                      </td>
                      <td className="num">{h.hours.toFixed(1)} h</td>
                      <td className="muted">last {h.last}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : d.team.length ? (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {d.team.map((m) => (
                  <li key={m.id}>
                    <Link href={`/manage/search/person/${m.id}`}>{m.name}</Link> {m.title && <span className="muted">· {m.title}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No team set. Add one in Management, Project teams.</p>
            )}
          </div>
        </div>
        <TimelineFilters base={base} area={area} only={only} areas={AREAS.filter((a) => !['Timesheet', 'HR', 'Company'].includes(a))} />
        <div className="o-panel">
          <TimelineView lines={d.page.lines} timeZone={d.tz} olderHref={d.page.next ? `${base}?${new URLSearchParams({ ...keep, before: d.page.next })}` : null} />
        </div>
      </div>
    </>
  );
}
