import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { getSession, query } from '@orbit/core/next';
import { memberships, users } from '@orbit/db';
import { KpiStrip } from '@orbit/ui';
import { canSearch, reachOf } from '@/activity/access';
import { AREAS, timeline } from '@/activity/timeline';
import { TimelineFilters, TimelineView } from '@/activity/TimelineView';

export const dynamic = 'force-dynamic';

const ROLE: Record<string, string> = { employee: 'Employee', supervisor: 'Supervisor', project_manager: 'Project manager', management: 'Management', company_admin: 'Company admin' };
const PAGE = 80;

/** One person: who they are, and everything they did, newest first, with approvals and files. */
export default async function Person({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ before?: string; area?: string; only?: string }> }) {
  const s = await getSession();
  if (s.state !== 'ok' || !canSearch(s.ctx)) redirect('/manage');
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const f = await searchParams;
  const before = f.before && !Number.isNaN(Date.parse(f.before)) ? new Date(f.before) : undefined;
  const only = f.only === 'files' || f.only === 'decisions' ? f.only : undefined;
  const area = AREAS.includes(f.area ?? '') ? f.area : undefined;
  const d = await query(async (tx, ctx) => {
    const reach = await reachOf(tx, ctx);
    if (!reach.all && !reach.people.has(id.data)) return null;
    const boss = alias(memberships, 'boss');
    const bossUser = alias(users, 'boss_user');
    const [p] = await tx
      .select({ m: memberships, u: users, boss: bossUser.name })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .leftJoin(boss, eq(boss.id, memberships.supervisorId))
      .leftJoin(bossUser, eq(bossUser.id, boss.userId))
      .where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.id, id.data)));
    if (!p) return null;
    const month = await timeline(tx, { companyId: ctx.companyId, actor: id.data, since: new Date(Date.now() - 30 * 86_400_000), limit: 500 });
    const page = await timeline(tx, { companyId: ctx.companyId, actor: id.data, before, limit: PAGE }, { area, only });
    return { p, month: month.lines, page, tz: ctx.timezone };
  });
  if (!d) notFound();
  const { p } = d;
  const base = `/manage/search/person/${id.data}`;
  const keep = new URLSearchParams({ ...(area ? { area } : {}), ...(only ? { only } : {}) });
  const count = (k: string) => d.month.filter((l) => l.kind === k).length;
  return (
    <>
      <header className="o-top">
        <span className="o-crumbs">
          <Link href="/manage/search">Search</Link> / <strong>{p.u.name}</strong>
        </span>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>{p.u.name}</h1>
            <p>
              {[p.m.title, p.m.title === (ROLE[p.m.role] ?? p.m.role) ? null : (ROLE[p.m.role] ?? p.m.role), p.u.email, p.boss ? `reports to ${p.boss}` : null, `with the company since ${p.m.createdAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`, p.m.status !== 'active' ? p.m.status : null].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <KpiStrip
          items={[
            { value: String(d.month.length), label: 'Actions, last 30 days' },
            { value: String(count('approval')), label: 'Approvals' },
            { value: String(count('rejection')), label: 'Rejected or returned', tone: count('rejection') ? 'hivis' : undefined },
            { value: String(count('file')), label: 'Files uploaded' },
            { value: String(count('submit')), label: 'Submitted' },
          ]}
        />
        <TimelineFilters base={base} area={area} only={only} areas={AREAS} />
        <div className="o-panel">
          <TimelineView lines={d.page.lines} timeZone={d.tz} showWho={false} olderHref={d.page.next ? `${base}?${new URLSearchParams({ ...Object.fromEntries(keep), before: d.page.next })}` : null} />
        </div>
      </div>
    </>
  );
}
