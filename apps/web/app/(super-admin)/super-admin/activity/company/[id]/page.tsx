import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, desc, eq, gt, isNotNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@orbit/core/next';
import { auditLog, companies, memberships, users, withTenant } from '@orbit/db';
import { KpiStrip } from '@orbit/ui';
import { AREAS, timeline } from '@/activity/timeline';
import { TimelineFilters, TimelineView } from '@/activity/TimelineView';
import { requireSuperAdminPage } from '../../../data';

export const dynamic = 'force-dynamic';
const PAGE = 100;

/** Super Admin > Activity > one company: who is active, and everything that happened, newest first. */
export default async function CompanyActivity({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ before?: string; area?: string; only?: string; person?: string }> }) {
  const me = await requireSuperAdminPage();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const db = await getDb();
  const [c] = await db.select().from(companies).where(eq(companies.id, id.data));
  if (!c) notFound();
  const f = await searchParams;
  const before = f.before && !Number.isNaN(Date.parse(f.before)) ? new Date(f.before) : undefined;
  const only = f.only === 'files' || f.only === 'decisions' ? f.only : undefined;
  const area = AREAS.includes(f.area ?? '') ? f.area : undefined;
  const person = z.uuid().safeParse(f.person).success ? f.person : undefined;
  const d = await withTenant(db, { companyId: c.id, userId: me.userId }, async (tx) => {
    const people = await tx
      .select({ id: memberships.id, name: users.name, role: memberships.role, title: memberships.title })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.companyId, c.id), ne(memberships.status, 'removed')))
      .orderBy(users.name)
      .limit(2000);
    const since = new Date(Date.now() - 30 * 86_400_000);
    const busiest = await tx
      .select({ id: auditLog.actorId, n: sql<number>`count(*)::int` })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, c.id), gt(auditLog.at, since), isNotNull(auditLog.actorId)))
      .groupBy(auditLog.actorId)
      .orderBy(desc(sql`count(*)`))
      .limit(8);
    const month = await timeline(tx, { companyId: c.id, since, limit: 1000 });
    const page = await timeline(tx, { companyId: c.id, actor: person, before, limit: PAGE }, { area, only });
    return { people, busiest, month: month.lines, page };
  });
  const names = new Map(d.people.map((p) => [p.id, p.name]));
  const base = `/super-admin/activity/company/${c.id}`;
  const keep = { ...(area ? { area } : {}), ...(only ? { only } : {}), ...(person ? { person } : {}) };
  const count = (k: string) => d.month.filter((l) => l.kind === k).length;
  return (
    <>
      <header className="o-top">
        <span className="o-crumbs">
          <Link href="/super-admin/activity">Activity</Link> / <strong>{c.name}</strong>
        </span>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>{c.name}</h1>
            <p>
              {c.stage} · {c.status} · {d.people.length} people · joined {c.createdAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · <Link href={`/super-admin/companies/${c.id}`}>Company settings</Link>
            </p>
          </div>
        </div>
        <KpiStrip
          items={[
            { value: String(d.month.length >= 1000 ? '1000+' : d.month.length), label: 'Actions, last 30 days' },
            { value: String(count('approval')), label: 'Approvals' },
            { value: String(count('rejection')), label: 'Rejected or returned' },
            { value: String(count('file')), label: 'Files uploaded' },
            { value: String(new Set(d.month.map((l) => l.byId).filter(Boolean)).size), label: 'Active people' },
          ]}
        />
        {d.busiest.length > 0 && (
          <div className="o-panel">
            <h2 style={{ marginTop: 0 }}>Most active this month</h2>
            <div className="o-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {d.busiest.map((b) => (
                <Link key={b.id} className="o-btn small" href={`${base}?person=${b.id}`}>
                  {names.get(b.id!) ?? 'Former member'} · {b.n}
                </Link>
              ))}
            </div>
          </div>
        )}
        <form className="o-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {area && <input type="hidden" name="area" value={area} />}
          {only && <input type="hidden" name="only" value={only} />}
          <select className="o-select" name="person" defaultValue={person ?? ''} aria-label="Person" style={{ maxWidth: 320 }}>
            <option value="">Everyone</option>
            {d.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.title ? ` · ${p.title}` : ''}
              </option>
            ))}
          </select>
          <button className="o-btn small" type="submit">
            Show
          </button>
        </form>
        <TimelineFilters base={base} extra={person ? { person } : {}} area={area} only={only} areas={AREAS} />
        <div className="o-panel">
          <TimelineView lines={d.page.lines} timeZone={c.timezone} linkRecords={false} olderHref={d.page.next ? `${base}?${new URLSearchParams({ ...keep, before: d.page.next })}` : null} />
        </div>
      </div>
    </>
  );
}
