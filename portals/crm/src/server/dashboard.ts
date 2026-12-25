import { and, count, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { SessionContext } from '@orbit/core';
import { crmLeads, crmProjects, crmTasks, type Tx } from '@orbit/db';
import { canBill, isBoss, OPEN_STAGES, STAGES } from '../config';
import { list as bookingList } from './bookings';
import { leadAccess, myAccess } from './access';
import { marketOf, leadScope, myRole, settings, team, sellers, today, zoned } from './shared';
import { overdueCount } from './tasks';
import { portalsNeedingWork, portalsToStart } from './portals';
import { pendingDiscounts, stock } from './units';
import { unreadFor } from './whatsapp';

export async function overview(tx: Tx, ctx: SessionContext) {
  const me = await myRole(tx, ctx);
  const day = today(ctx);
  const month = zoned(`${day.slice(0, 7)}-01`, '00:00', ctx.timezone);
  const sells = me === 'exec' || isBoss(me);
  const mine = and(eq(crmLeads.companyId, ctx.companyId), await leadScope(tx, ctx, me));
  const setup = me === 'admin' ? await setupSteps(tx, ctx) : null;

  const sales = !sells ? null : await (async () => {
    const stages = await tx.select({ stage: crmLeads.stage, n: count() }).from(crmLeads).where(mine).groupBy(crmLeads.stage);
    const n = (ids: string[]) => stages.filter((s) => ids.includes(s.stage)).reduce((t, s) => t + s.n, 0);
    const [{ fresh }] = await tx.select({ fresh: count() }).from(crmLeads).where(and(mine, gte(crmLeads.createdAt, month)));
    const [{ waiting }] = await tx.select({ waiting: count() }).from(crmLeads).where(and(mine, eq(crmLeads.stage, 'new'), isNull(crmLeads.firstContactAt), lt(crmLeads.createdAt, new Date(Date.now() - 864e5))));
    const [{ nobody }] = isBoss(me) ? await tx.select({ nobody: count() }).from(crmLeads).where(and(mine, isNull(crmLeads.ownerId), inArray(crmLeads.stage, OPEN_STAGES))) : [{ nobody: 0 }];
    const start = zoned(day, '00:00', ctx.timezone);
    const [{ visits }] = await tx.select({ visits: count() }).from(crmTasks).innerJoin(crmLeads, eq(crmLeads.id, crmTasks.leadId)).where(and(leadAccess(await myAccess(tx, ctx)), eq(crmTasks.companyId, ctx.companyId), eq(crmTasks.kind, 'visit'), isNull(crmTasks.doneAt), gte(crmTasks.dueAt, start), lt(crmTasks.dueAt, new Date(start.getTime() + 7 * 864e5)), isBoss(me) ? undefined : eq(crmTasks.ownerId, ctx.membershipId)));
    const sources = await tx.select({ source: crmLeads.source, n: count(), booked: sql<number>`(count(*) filter (where ${crmLeads.stage} = 'booked'))::int` }).from(crmLeads).where(and(mine, gte(crmLeads.createdAt, new Date(Date.now() - 90 * 864e5)))).groupBy(crmLeads.source).orderBy(sql`count(*) desc`).limit(8);
    const local = sql<string>`to_char(${crmLeads.createdAt} at time zone ${sql.raw(`'${ctx.timezone.replace(/[^\w/+-]/g, '')}'`)}, 'YYYY-MM-DD')`;
    const perDay = await tx.select({ day: local, n: count() }).from(crmLeads).where(and(mine, gte(crmLeads.createdAt, new Date(Date.now() - 15 * 864e5)))).groupBy(local);
    const days = Array.from({ length: 14 }, (_, i) => today(ctx, new Date(Date.now() - (13 - i) * 864e5))).map((d) => ({ day: d, n: perDay.find((x) => x.day === d)?.n ?? 0 }));
    return { open: n(OPEN_STAGES), fresh, waiting, nobody, visits, funnel: STAGES.filter((s) => s.id !== 'lost').map((s) => ({ id: s.id, label: s.label, n: n([s.id]) })), lost: n(['lost']), sources, days, overdueTasks: await overdueCount(tx, ctx), unread: await unreadFor(tx, ctx) };
  })();

  const money = !(sells || canBill(me)) ? null : await (async () => {
    const { rows } = await bookingList(tx, ctx);
    const active = rows.filter((r) => r.status === 'active');
    const now = active.filter((r) => r.bookedAt >= month);
    return { bookings: now.length, value: now.reduce((t, r) => t + r.agreementValue, 0), paid: active.reduce((t, r) => t + r.paid, 0), due: active.reduce((t, r) => t + r.due, 0), overdue: active.reduce((t, r) => t + r.overdue, 0), late: active.filter((r) => r.overdue > 0).map((r) => ({ id: r.id, number: r.number, buyer: r.buyer, amount: r.overdue })).slice(0, 5) };
  })();

  const crew = !isBoss(me) ? null : await (async () => {
    const rows = await tx.select({ id: crmLeads.ownerId, open: sql<number>`(count(*) filter (where ${crmLeads.stage} in ('new','contacted','visit','negotiation')))::int`, booked: sql<number>`(count(*) filter (where ${crmLeads.stage} = 'booked'))::int`, total: count() }).from(crmLeads).where(mine).groupBy(crmLeads.ownerId);
    return sellers(await team(tx, ctx)).map((p) => {
      const r = rows.find((x) => x.id === p.id);
      return { id: p.id, name: p.name, role: p.role, open: r?.open ?? 0, booked: r?.booked ?? 0, total: r?.total ?? 0 };
    }).filter((p) => p.total || p.role === 'exec').sort((a, b) => b.booked - a.booked || b.open - a.open);
  })();
  const units = sells ? [...(await stock(tx, ctx)).values()].reduce((t, s) => ({ total: t.total + s.total, available: t.available + s.available, held: t.held + s.held, booked: t.booked + s.booked }), { total: 0, available: 0, held: 0, booked: 0 }) : null;
  return { me, name: ctx.name, setup, sites: me === 'admin' ? await portalsNeedingWork(tx, ctx) : [], sales, money, crew, units, discounts: isBoss(me) ? await pendingDiscounts(tx, ctx) : 0 };
}
export type Overview = Awaited<ReturnType<typeof overview>>;

/** The first steps for a new company, until they are done. */
async function setupSteps(tx: Tx, ctx: SessionContext) {
  const projects = await tx.select({ id: crmProjects.id, isSample: crmProjects.isSample }).from(crmProjects).where(eq(crmProjects.companyId, ctx.companyId));
  const real = projects.some((p) => !p.isSample);
  const [{ leads }] = await tx.select({ leads: count() }).from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.isSample, false)));
  const people = await team(tx, ctx);
  const cfg = await settings(tx, ctx.companyId);
  const steps = [
    { label: 'Add your first project and its units', href: '/estatedesk/admin/projects', done: real },
    { label: 'Invite your sales team and give each person a CRM role', href: '/manage/company/people', done: people.length > 1 },
    ...((n) => (n === null ? [] : [{ label: 'Connect the property sites you advertise on', href: '/estatedesk/admin/connect', done: n === 0 }]))(await portalsToStart(tx, ctx)),
    { label: 'Bring in leads: add one, import a file or connect a source', href: '/estatedesk/admin/connect', done: leads > 0 },
    { label: `Fill in your company name and ${(await marketOf(tx, ctx.companyId)).taxId} for invoices`, href: '/estatedesk/admin/settings', done: !!cfg.legalName },
  ];
  return { steps, done: steps.every((s) => s.done), empty: projects.length === 0, sample: projects.some((p) => p.isSample) };
}
