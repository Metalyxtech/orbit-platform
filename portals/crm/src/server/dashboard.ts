import { and, asc, count, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { SessionContext } from '@orbit/core';
import { crmLeads, crmProjects, crmReceipts, crmTasks, type Tx } from '@orbit/db';
import { canBill, isBoss, OPEN_STAGES, STAGES } from '../config';
import { targets } from './admin';
import { overview as attendance } from './attendance';
import { list as bookingList } from './bookings';
import { leadAccess, myAccess } from './access';
import { leadScope, marketOf, myRole, names, settings, team, sellers, today, zoned } from './shared';
import { overdueCount } from './tasks';
import { portalsNeedingWork, portalsToStart } from './portals';
import { pendingDiscounts, projects, stock } from './units';
import { unreadFor } from './whatsapp';

/** The last n months up to this one, oldest first: ["2026-11", "2026-12"]. */
const lastMonths = (day: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - n + i, 1)).toISOString().slice(0, 7));

export async function overview(tx: Tx, ctx: SessionContext) {
  const me = await myRole(tx, ctx);
  const day = today(ctx);
  const month = zoned(`${day.slice(0, 7)}-01`, '00:00', ctx.timezone);
  const months = lastMonths(day, 6);
  // The same number of days of last month, so the change is fair on the 3rd as well as on the 30th.
  const before = zoned(`${months[4]}-01`, '00:00', ctx.timezone);
  const beforeEnd = new Date(Math.min(month.getTime(), before.getTime() + Date.now() - month.getTime()));
  const sells = me === 'exec' || isBoss(me);
  const mine = and(eq(crmLeads.companyId, ctx.companyId), await leadScope(tx, ctx, me));
  const setup = me === 'admin' ? await setupSteps(tx, ctx) : null;

  const sales = !sells ? null : await (async () => {
    const stages = await tx.select({ stage: crmLeads.stage, n: count(), value: sql<number>`coalesce(sum(${crmLeads.budgetLakh}), 0)::float8 * 100000` }).from(crmLeads).where(mine).groupBy(crmLeads.stage);
    const n = (ids: string[]) => stages.filter((s) => ids.includes(s.stage)).reduce((t, s) => t + s.n, 0);
    const [{ fresh }] = await tx.select({ fresh: count() }).from(crmLeads).where(and(mine, gte(crmLeads.createdAt, month)));
    const [{ freshBefore }] = await tx.select({ freshBefore: count() }).from(crmLeads).where(and(mine, gte(crmLeads.createdAt, before), lt(crmLeads.createdAt, beforeEnd)));
    const [{ waiting }] = await tx.select({ waiting: count() }).from(crmLeads).where(and(mine, eq(crmLeads.stage, 'new'), isNull(crmLeads.firstContactAt), lt(crmLeads.createdAt, new Date(Date.now() - 864e5))));
    const [{ nobody }] = isBoss(me) ? await tx.select({ nobody: count() }).from(crmLeads).where(and(mine, isNull(crmLeads.ownerId), inArray(crmLeads.stage, OPEN_STAGES))) : [{ nobody: 0 }];
    const start = zoned(day, '00:00', ctx.timezone);
    const [{ visits }] = await tx.select({ visits: count() }).from(crmTasks).innerJoin(crmLeads, eq(crmLeads.id, crmTasks.leadId)).where(and(leadAccess(await myAccess(tx, ctx)), eq(crmTasks.companyId, ctx.companyId), eq(crmTasks.kind, 'visit'), isNull(crmTasks.doneAt), gte(crmTasks.dueAt, start), lt(crmTasks.dueAt, new Date(start.getTime() + 7 * 864e5)), isBoss(me) ? undefined : eq(crmTasks.ownerId, ctx.membershipId)));
    // Open follow-ups that are late or due today: my own, or the whole team's for a manager.
    const plan = await tx.select({ id: crmTasks.id, title: crmTasks.title, kind: crmTasks.kind, dueAt: crmTasks.dueAt, leadId: crmLeads.id, phoneNorm: crmLeads.phoneNorm, ownerId: crmTasks.ownerId }).from(crmTasks).innerJoin(crmLeads, eq(crmLeads.id, crmTasks.leadId)).where(and(leadAccess(await myAccess(tx, ctx)), eq(crmTasks.companyId, ctx.companyId), isNull(crmTasks.doneAt), lt(crmTasks.dueAt, new Date(start.getTime() + 864e5)), isBoss(me) ? undefined : eq(crmTasks.ownerId, ctx.membershipId))).orderBy(asc(crmTasks.dueAt)).limit(50);
    const hot = await tx.select({ id: crmLeads.id, name: crmLeads.name, phoneNorm: crmLeads.phoneNorm, stage: crmLeads.stage, budgetLakh: crmLeads.budgetLakh, requirement: crmLeads.requirement, ownerId: crmLeads.ownerId }).from(crmLeads).where(and(mine, eq(crmLeads.interest, 'hot'), inArray(crmLeads.stage, OPEN_STAGES))).orderBy(desc(crmLeads.budgetLakh)).limit(5);
    const who = await names(tx, [...plan, ...hot].map((x) => x.ownerId));
    const sources = await tx.select({ source: crmLeads.source, n: count(), booked: sql<number>`(count(*) filter (where ${crmLeads.stage} = 'booked'))::int` }).from(crmLeads).where(and(mine, gte(crmLeads.createdAt, new Date(Date.now() - 90 * 864e5)))).groupBy(crmLeads.source).orderBy(sql`count(*) desc`).limit(8);
    const local = sql<string>`to_char(${crmLeads.createdAt} at time zone ${sql.raw(`'${ctx.timezone.replace(/[^\w/+-]/g, '')}'`)}, 'YYYY-MM-DD')`;
    const perDay = await tx.select({ day: local, n: count() }).from(crmLeads).where(and(mine, gte(crmLeads.createdAt, new Date(Date.now() - 15 * 864e5)))).groupBy(local);
    const days = Array.from({ length: 14 }, (_, i) => today(ctx, new Date(Date.now() - (13 - i) * 864e5))).map((d) => ({ day: d, n: perDay.find((x) => x.day === d)?.n ?? 0 }));
    return { open: n(OPEN_STAGES), openValue: stages.filter((x) => (OPEN_STAGES as string[]).includes(x.stage)).reduce((t, x) => t + x.value, 0), fresh, freshBefore, today: { count: plan.length, late: plan.filter((t) => t.dueAt.getTime() < Date.now()).length, rows: plan.slice(0, 6).map((t) => ({ ...t, owner: who.get(t.ownerId) ?? '', late: t.dueAt.getTime() < Date.now(), old: t.dueAt < start })) }, hot: hot.map((l) => ({ ...l, owner: l.ownerId ? (who.get(l.ownerId) ?? '') : '' })), waiting, nobody, visits, funnel: STAGES.filter((s) => s.id !== 'lost').map((s) => ({ id: s.id, label: s.label, n: n([s.id]), value: stages.find((x) => x.stage === s.id)?.value ?? 0 })), lost: n(['lost']), sources, days, overdueTasks: await overdueCount(tx, ctx), unread: await unreadFor(tx, ctx) };
  })();

  const money = !(sells || canBill(me)) ? null : await (async () => {
    const { rows } = await bookingList(tx, ctx);
    const active = rows.filter((r) => r.status === 'active');
    const now = active.filter((r) => r.bookedAt >= month);
    const stages = active.flatMap((r) => r.stages.map((s) => s.id));
    const got = stages.length ? await tx.select({ month: sql<string>`to_char(${crmReceipts.receivedOn}, 'YYYY-MM')`, sum: sql<number>`sum(${crmReceipts.amount})::float8` }).from(crmReceipts).where(and(inArray(crmReceipts.milestoneId, stages), gte(crmReceipts.receivedOn, `${months[0]}-01`))).groupBy(sql`1`) : [];
    const soldIn = (id: string) => active.filter((r) => today(ctx, r.bookedAt).slice(0, 7) === id);
    return { perMonth: months.map((id) => ({ month: id, sold: soldIn(id).length, value: soldIn(id).reduce((t, r) => t + r.agreementValue, 0), received: got.find((g) => g.month === id)?.sum ?? 0 })), bookingsBefore: active.filter((r) => r.bookedAt >= before && r.bookedAt < beforeEnd).length, next: active.flatMap((r) => r.stages.filter((s) => (s.state === 'due' || s.state === 'part') && s.dueOn).map((s) => ({ id: r.id, buyer: r.buyer, unitNo: r.unitNo, stage: s.name, dueOn: s.dueOn!, left: s.left }))).sort((a, b) => a.dueOn.localeCompare(b.dueOn)).slice(0, 5), bookings: now.length, value: now.reduce((t, r) => t + r.agreementValue, 0), paid: active.reduce((t, r) => t + r.paid, 0), due: active.reduce((t, r) => t + r.due, 0), overdue: active.reduce((t, r) => t + r.overdue, 0), late: active.filter((r) => r.overdue > 0).map((r) => ({ id: r.id, number: r.number, buyer: r.buyer, amount: r.overdue })).slice(0, 5) };
  })();

  const crew = !isBoss(me) ? null : await (async () => {
    const rows = await tx.select({ id: crmLeads.ownerId, open: sql<number>`(count(*) filter (where ${crmLeads.stage} in ('new','contacted','visit','negotiation')))::int`, booked: sql<number>`(count(*) filter (where ${crmLeads.stage} = 'booked'))::int`, total: count() }).from(crmLeads).where(mine).groupBy(crmLeads.ownerId);
    return sellers(await team(tx, ctx)).map((p) => {
      const r = rows.find((x) => x.id === p.id);
      return { id: p.id, name: p.name, role: p.role, open: r?.open ?? 0, booked: r?.booked ?? 0, total: r?.total ?? 0 };
    }).filter((p) => p.total || p.role === 'exec').sort((a, b) => b.booked - a.booked || b.open - a.open);
  })();
  const perProject = sells ? await stock(tx, ctx) : new Map<string, { total: number; available: number; held: number; booked: number; blocked: number }>();
  const sold = sells ? (await projects(tx, ctx)).filter((p) => p.active && perProject.get(p.id)?.total).map((p) => ({ id: p.id, name: p.name, ...perProject.get(p.id)! })) : [];
  const goal = sells ? (await targets(tx, ctx)).rows.reduce((t, r) => ({ bookings: t.bookings + r.bookings, sold: t.sold + r.sold, visits: t.visits + r.visits, visited: t.visited + r.visited }), { bookings: 0, sold: 0, visits: 0, visited: 0 }) : null;
  const a = await attendance(tx, ctx);
  const checkIn = { inAt: a.today?.inAt ?? null, outAt: a.today?.outAt ?? null, team: a.people && { total: a.people.length, here: a.people.filter((p) => p.row).length, late: a.people.filter((p) => p.row?.late).length, away: a.people.filter((p) => p.row?.place === 'away').length, missing: a.people.filter((p) => !p.row).map((p) => ({ id: p.id, name: p.name })) } };
  const units = sells ? [...perProject.values()].reduce((t, s) => ({ total: t.total + s.total, available: t.available + s.available, held: t.held + s.held, booked: t.booked + s.booked }), { total: 0, available: 0, held: 0, booked: 0 }) : null;
  return { me, name: ctx.name, day, checkIn, goal, projects: sold, setup, sites: me === 'admin' ? await portalsNeedingWork(tx, ctx) : [], sales, money, crew, units, discounts: isBoss(me) ? await pendingDiscounts(tx, ctx) : 0 };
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
