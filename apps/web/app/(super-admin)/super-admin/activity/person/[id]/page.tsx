import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@orbit/core/next';
import { users, withTenant } from '@orbit/db';
import { Chip, KpiStrip } from '@orbit/ui';
import { asSuperAdmin, personCompanies } from '@/activity/platform';
import { AREAS, timeline, type TimelineLine } from '@/activity/timeline';
import { TimelineFilters, TimelineView } from '@/activity/TimelineView';
import { requireSuperAdminPage } from '../../../data';
import { shownEmail } from '@orbit/core/no-login';

export const dynamic = 'force-dynamic';
const PAGE = 80;

/** Super Admin > Activity > one person: their companies and everything they did, in every company. */
export default async function PersonActivity({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ before?: string; area?: string; only?: string; company?: string }> }) {
  const me = await requireSuperAdminPage();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.id, id.data));
  if (!u) notFound();
  const f = await searchParams;
  const before = f.before && !Number.isNaN(Date.parse(f.before)) ? new Date(f.before) : undefined;
  const only = f.only === 'files' || f.only === 'decisions' ? f.only : undefined;
  const area = AREAS.includes(f.area ?? '') ? f.area : undefined;
  const mships = await asSuperAdmin(me.userId, (tx) => personCompanies(tx, u.id));
  const scope = f.company ? mships.filter((m) => m.company_id === f.company) : mships;
  // Each company is read on its own (its data is separate); the newest lines of all are merged.
  const pages = await Promise.all(
    scope.slice(0, 25).map((m) =>
      withTenant(db, { companyId: m.company_id, userId: me.userId }, (tx) => timeline(tx, { companyId: m.company_id, actor: m.membership_id, before, limit: PAGE }, { area, only })).then((p) => ({ m, p })),
    ),
  );
  const lines: TimelineLine[] = pages
    .flatMap(({ m, p }) => p.lines.map((l) => ({ ...l, by: m.company })))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, PAGE);
  const next = lines.length === PAGE || pages.some(({ p }) => p.next) ? lines[lines.length - 1]?.at.toISOString() : null;
  const base = `/super-admin/activity/person/${u.id}`;
  const keep = { ...(area ? { area } : {}), ...(only ? { only } : {}), ...(f.company ? { company: f.company } : {}) };
  return (
    <>
      <header className="o-top">
        <span className="o-crumbs">
          <Link href="/super-admin/activity?tab=people">Activity</Link> / <strong>{u.name}</strong>
        </span>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>
              {u.name} {u.isSuperAdmin && <Chip tone="steel">Super Admin</Chip>}
            </h1>
            <p>
              {shownEmail(u.email)} · signed up {u.createdAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
            </p>
          </div>
        </div>
        <KpiStrip
          items={[
            { value: String(mships.length), label: 'Companies' },
            { value: String(lines.filter((l) => l.kind === 'approval').length), label: 'Approvals (this page)' },
            { value: String(lines.filter((l) => l.kind === 'file').length), label: 'Files (this page)' },
          ]}
        />
        <div className="o-panel flush">
          <div className="o-scroll">
            <table className="o-table">
              <thead>
                <tr>
                  <th scope="col">Company</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                  <th scope="col">Joined</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {mships.map((m) => (
                  <tr key={m.membership_id}>
                    <td>
                      <Link href={`/super-admin/activity/company/${m.company_id}?person=${m.membership_id}`}>{m.company}</Link>
                    </td>
                    <td>
                      {m.role.replace('_', ' ')}
                      {m.title ? ` · ${m.title}` : ''}
                    </td>
                    <td>{m.status}</td>
                    <td>{new Date(m.joined).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                    <td>
                      <Link className="o-btn small" href={`${base}?company=${m.company_id}`}>
                        Only this company
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <TimelineFilters base={base} extra={f.company ? { company: f.company } : {}} area={area} only={only} areas={AREAS} />
        <div className="o-panel">
          <TimelineView lines={lines} timeZone="Asia/Kolkata" linkRecords={false} olderHref={next ? `${base}?${new URLSearchParams({ ...keep, before: next })}` : null} />
        </div>
      </div>
    </>
  );
}
