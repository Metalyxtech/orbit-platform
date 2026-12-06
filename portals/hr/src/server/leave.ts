import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';
import { audit, type ActionContext, type SessionContext } from '@orbit/core';
import { attendanceFacts } from '@orbit/core/attendance';
import { hrLeaveEntered, hrLeaveRequests, hrLeaveTypes, type Tx } from '@orbit/db';
import { isNoLogin } from '@orbit/core/no-login';
import { DEFAULT_LEAVE_TYPES, leaveDays } from '../config';
import { activePeople, isHrStaff, myRole, requireHrStaff } from './shared';
import { decisionFor, endorse, endorsedIds, leaveRoute, type Side } from './route';

// Leave: types with days per year, requests, approval by the person's supervisor, HR or admin, and
// balances per year. Approved leave shows in Timesheet (My week, roster) through @orbit/core/attendance.

const dateSchema = z.iso.date();
const today = (ctx: SessionContext) => new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });

/** The company's leave types; the default set is created the first time HR opens it. */
export async function leaveTypes(tx: Tx, ctx: SessionContext, includeInactive = false) {
  let rows = await tx.select().from(hrLeaveTypes).where(eq(hrLeaveTypes.companyId, ctx.companyId)).orderBy(asc(hrLeaveTypes.code));
  if (!rows.length) {
    await tx
      .insert(hrLeaveTypes)
      .values(DEFAULT_LEAVE_TYPES.map((t) => ({ companyId: ctx.companyId, ...t })))
      .onConflictDoNothing();
    rows = await tx.select().from(hrLeaveTypes).where(eq(hrLeaveTypes.companyId, ctx.companyId)).orderBy(asc(hrLeaveTypes.code));
  }
  return includeInactive ? rows : rows.filter((r) => r.active);
}

const typeInput = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(2, 'Name the leave type').max(60),
  code: z.string().trim().toUpperCase().min(1).max(8),
  daysPerYear: z.coerce.number().min(0).max(366),
  paid: z.boolean(),
  active: z.boolean().default(true),
});

export async function saveLeaveType(tx: Tx, ctx: ActionContext, raw: z.input<typeof typeInput>) {
  requireHrStaff(await myRole(tx, ctx));
  const v = typeInput.parse(raw);
  const values = { name: v.name, code: v.code, daysPerYear: v.daysPerYear, paid: v.paid, active: v.active };
  if (v.id) await tx.update(hrLeaveTypes).set(values).where(and(eq(hrLeaveTypes.id, v.id), eq(hrLeaveTypes.companyId, ctx.companyId)));
  else await tx.insert(hrLeaveTypes).values({ companyId: ctx.companyId, ...values });
  await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: 'hr.leave_type', entity: 'hr_leave_types', entityId: v.id, data: { summary: [`Leave type ${v.code} ${v.name}: ${v.daysPerYear} days a year${v.paid ? '' : ' (unpaid)'}`] }, requestId: ctx.requestId });
  return { ok: true as const };
}

/** Days used (approved) and waiting (pending) per leave type for one person in a year. */
export async function balances(tx: Tx, ctx: SessionContext, membershipId: string, year: number) {
  const types = await leaveTypes(tx, ctx);
  const reqs = await tx
    .select({ typeId: hrLeaveRequests.leaveTypeId, days: hrLeaveRequests.days, status: hrLeaveRequests.status })
    .from(hrLeaveRequests)
    .where(and(eq(hrLeaveRequests.companyId, ctx.companyId), eq(hrLeaveRequests.membershipId, membershipId), gte(hrLeaveRequests.fromDate, `${year}-01-01`), lte(hrLeaveRequests.fromDate, `${year}-12-31`), inArray(hrLeaveRequests.status, ['approved', 'pending'])));
  return types.map((t) => {
    const used = reqs.filter((r) => r.typeId === t.id && r.status === 'approved').reduce((s, r) => s + r.days, 0);
    const pending = reqs.filter((r) => r.typeId === t.id && r.status === 'pending').reduce((s, r) => s + r.days, 0);
    return { id: t.id, code: t.code, name: t.name, paid: t.paid, allowance: t.daysPerYear, used, pending, left: t.paid ? Math.max(0, t.daysPerYear - used - pending) : null };
  });
}

const requestInput = z.object({
  leaveTypeId: z.uuid(),
  from: dateSchema,
  to: dateSchema,
  halfDay: z.boolean().default(false),
  reason: z.string().trim().min(3, 'Give a short reason').max(500),
});

export async function requestLeave(tx: Tx, ctx: ActionContext, raw: z.input<typeof requestInput>) {
  return createLeave(tx, ctx, ctx.membershipId, requestInput.parse(raw), 'You');
}

/** Files a leave request for `who` (the signed-in person, or someone they ask for). */
async function createLeave(tx: Tx, ctx: ActionContext, who: string, v: z.output<typeof requestInput>, whoName: string) {
  const to = v.halfDay ? v.from : v.to;
  if (to < v.from) throw new Error('The last day is before the first day');
  if (v.from < addDays(today(ctx), -30)) throw new Error('Leave can be asked for up to 30 days back');
  const [type] = await tx.select().from(hrLeaveTypes).where(and(eq(hrLeaveTypes.id, v.leaveTypeId), eq(hrLeaveTypes.companyId, ctx.companyId), eq(hrLeaveTypes.active, true)));
  if (!type) throw new Error('Choose a leave type');
  const overlap = await tx
    .select({ id: hrLeaveRequests.id })
    .from(hrLeaveRequests)
    .where(and(eq(hrLeaveRequests.membershipId, who), inArray(hrLeaveRequests.status, ['pending', 'approved']), lte(hrLeaveRequests.fromDate, to), gte(hrLeaveRequests.toDate, v.from)));
  if (overlap.length) throw new Error(`${whoName} already ${whoName === 'You' ? 'have' : 'has'} leave on some of these days`);
  const facts = await attendanceFacts(tx, ctx.companyId, [], v.from, to);
  const days = leaveDays(v.from, to, v.halfDay, facts.weeklyOff, new Set(facts.holidays.keys()));
  if (days <= 0) throw new Error('These dates are all weekly off or holidays');
  if (type.paid) {
    const bal = (await balances(tx, ctx, who, Number(v.from.slice(0, 4)))).find((b) => b.id === type.id);
    if (bal && bal.left !== null && days > bal.left) throw new Error(`Only ${bal.left} days of ${type.name} left this year`);
  }
  const [created] = await tx.insert(hrLeaveRequests).values({ companyId: ctx.companyId, membershipId: who, leaveTypeId: type.id, fromDate: v.from, toDate: to, halfDay: v.halfDay, days, reason: v.reason }).returning({ id: hrLeaveRequests.id });
  return { ok: true as const, days, id: created.id };
}

/** People I can ask leave for: HR staff and company admins everyone, a supervisor the people who report to them. */
export async function teamForLeave(tx: Tx, ctx: SessionContext) {
  const me = await myRole(tx, ctx);
  const people = await activePeople(tx, ctx);
  const mine = isHrStaff(me) || ctx.role === 'company_admin' ? people : people.filter((p) => p.supervisorId === ctx.membershipId);
  return mine.filter((p) => p.membershipId !== ctx.membershipId).map((p) => ({ membershipId: p.membershipId, name: p.name, title: p.title, noLogin: isNoLogin(p.email) }));
}

const forInput = requestInput.extend({ membershipId: z.uuid() });

/**
 * Leave asked for on someone's behalf: a supervisor for a worker without a login (or one who is
 * away), or HR. HR's request is approved at once (HR records it); a supervisor's waits for HR,
 * because nobody approves leave they asked for themselves.
 */
export async function requestLeaveFor(tx: Tx, ctx: ActionContext, raw: z.input<typeof forInput>) {
  const { membershipId, ...v } = forInput.parse(raw);
  const person = (await teamForLeave(tx, ctx)).find((p) => p.membershipId === membershipId);
  if (!person) throw new Error('You can ask leave only for the people who report to you.');
  const created = await createLeave(tx, ctx, membershipId, v, person.name);
  const hr = isHrStaff(await myRole(tx, ctx)) || ctx.role === 'company_admin';
  try {
    await tx.transaction((sp) => sp.insert(hrLeaveEntered).values({ leaveId: created.id, companyId: ctx.companyId, enteredBy: ctx.membershipId }));
  } catch (err) {
    // Before the database update a supervisor's request is still filed; only HR's is approved at once.
    if (!/hr_leave_entered/.test(String(err)) && (err as { cause?: { code?: string } })?.cause?.code !== '42P01') throw err;
  }
  if (hr) {
    await tx.update(hrLeaveRequests).set({ status: 'approved', decidedBy: ctx.membershipId, decidedAt: new Date(), decisionNote: 'Recorded by HR' }).where(eq(hrLeaveRequests.id, created.id));
  }
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: hr ? 'hr.leave_approved' : 'hr.leave_asked',
    entity: 'hr_leave_requests',
    entityId: created.id,
    data: { summary: [`${hr ? 'Recorded' : 'Asked for'} ${created.days} days leave for ${person.name} from ${v.from}`] },
    requestId: ctx.requestId,
  });
  return { ok: true as const, days: created.days, approved: hr, name: person.name };
}

/** Who asked for this leave on someone's behalf, if anyone. */
async function enteredBy(tx: Tx, leaveId: string) {
  try {
    const [r] = await tx.transaction((sp) => sp.select({ by: hrLeaveEntered.enteredBy }).from(hrLeaveEntered).where(eq(hrLeaveEntered.leaveId, leaveId)));
    return r?.by ?? null;
  } catch {
    return null;
  }
}

export async function cancelLeave(tx: Tx, ctx: ActionContext, raw: { id: string }) {
  const id = z.uuid().parse(raw.id);
  const [r] = await tx.select().from(hrLeaveRequests).where(and(eq(hrLeaveRequests.id, id), eq(hrLeaveRequests.membershipId, ctx.membershipId)));
  if (!r || !['pending', 'approved'].includes(r.status)) throw new Error('This leave cannot be cancelled');
  if (r.status === 'approved' && r.fromDate <= today(ctx)) throw new Error('Leave that has started can only be changed by HR');
  await tx.update(hrLeaveRequests).set({ status: 'cancelled' }).where(eq(hrLeaveRequests.id, r.id));
  return { ok: true as const };
}

const viewOf = (r: typeof hrLeaveRequests.$inferSelect, type: string, name = '') => ({
  id: r.id,
  membershipId: r.membershipId,
  name,
  type,
  from: r.fromDate,
  to: r.toDate,
  halfDay: r.halfDay,
  days: r.days,
  reason: r.reason,
  status: r.status,
  decisionNote: r.decisionNote,
});
export type LeaveRow = ReturnType<typeof viewOf>;

/** My leave requests, latest first. */
export async function myLeave(tx: Tx, ctx: SessionContext) {
  const rows = await tx
    .select({ r: hrLeaveRequests, type: hrLeaveTypes.name })
    .from(hrLeaveRequests)
    .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequests.leaveTypeId))
    .where(and(eq(hrLeaveRequests.companyId, ctx.companyId), eq(hrLeaveRequests.membershipId, ctx.membershipId)))
    .orderBy(desc(hrLeaveRequests.fromDate))
    .limit(30);
  return rows.map(({ r, type }) => viewOf(r, type));
}

/** Who asked for each of these leave requests on someone's behalf (leave id -> membership id). */
async function enteredByMany(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  try {
    const rows = await tx.transaction((sp) => sp.select({ id: hrLeaveEntered.leaveId, by: hrLeaveEntered.enteredBy }).from(hrLeaveEntered).where(inArray(hrLeaveEntered.leaveId, ids)));
    return new Map(rows.map((r) => [r.id, r.by]));
  } catch {
    return new Map<string, string>();
  }
}

/**
 * The people whose leave I may act on in some way, with what I am for each (HR side: HR staff or
 * company admin; supervisor side: their supervisor). The company's leave route decides the rest.
 */
async function myLeavePeople(tx: Tx, ctx: SessionContext) {
  const me = await myRole(tx, ctx);
  const hr = isHrStaff(me) || ctx.role === 'company_admin';
  const people = await activePeople(tx, ctx);
  const active = new Set(people.map((p) => p.membershipId));
  const out = new Map<string, { name: string; side: Side; hasSupervisor: boolean; supervisorId: string | null }>();
  for (const p of people) {
    if (p.membershipId === ctx.membershipId) continue;
    const supervisor = p.supervisorId === ctx.membershipId;
    if (!hr && !supervisor) continue;
    const hasSupervisor = !!p.supervisorId && p.supervisorId !== p.membershipId && active.has(p.supervisorId);
    out.set(p.membershipId, { name: p.name, side: { hr, supervisor }, hasSupervisor, supervisorId: p.supervisorId });
  }
  return out;
}

/** Leave requests waiting for me, by the company's route. `signedOff`: the supervisor has signed off (HR approves next). */
export async function leaveQueue(tx: Tx, ctx: SessionContext) {
  const people = await myLeavePeople(tx, ctx);
  if (!people.size) return [];
  const rows = await tx
    .select({ r: hrLeaveRequests, type: hrLeaveTypes.name })
    .from(hrLeaveRequests)
    .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequests.leaveTypeId))
    .where(and(eq(hrLeaveRequests.companyId, ctx.companyId), eq(hrLeaveRequests.status, 'pending'), inArray(hrLeaveRequests.membershipId, [...people.keys()])))
    .orderBy(asc(hrLeaveRequests.fromDate));
  if (!rows.length) return [];
  const route = await leaveRoute(tx, ctx.companyId);
  const ids = rows.map((x) => x.r.id);
  const endorsed = await endorsedIds(tx, ctx.companyId, ids);
  const asked = await enteredByMany(tx, ids);
  const out = [];
  for (const { r, type } of rows) {
    const p = people.get(r.membershipId)!;
    const by = asked.get(r.id);
    // Nobody approves leave they asked for themselves (HR does).
    if (by === ctx.membershipId) continue;
    const step = decisionFor(route, p.side, { hasSupervisor: p.hasSupervisor, endorsed: endorsed.has(r.id), askedBySupervisor: !!by && by === p.supervisorId });
    if (step) out.push({ ...viewOf(r, type, p.name), step, signedOff: endorsed.has(r.id) || (!!by && by === p.supervisorId) });
  }
  return out;
}

export async function countQueue(tx: Tx, ctx: SessionContext) {
  try {
    return (await tx.transaction((sp) => leaveQueue(sp, ctx))).length;
  } catch {
    return 0;
  }
}

export async function decideLeave(tx: Tx, ctx: ActionContext, raw: { id: string; approve: boolean; note?: string }) {
  const v = z.object({ id: z.uuid(), approve: z.boolean(), note: z.string().trim().max(300).optional() }).parse(raw);
  const [r] = await tx.select().from(hrLeaveRequests).where(and(eq(hrLeaveRequests.id, v.id), eq(hrLeaveRequests.companyId, ctx.companyId))).for('update');
  if (!r || r.status !== 'pending') throw new Error('This request has already been decided');
  if (r.membershipId === ctx.membershipId) throw new Error('You cannot approve your own leave');
  const p = (await myLeavePeople(tx, ctx)).get(r.membershipId);
  if (!p) throw new Error('Only their supervisor or HR can decide this leave');
  const by = await enteredBy(tx, r.id);
  if (by === ctx.membershipId) throw new Error('You asked for this leave, so HR approves it.');
  const route = await leaveRoute(tx, ctx.companyId);
  const endorsed = (await endorsedIds(tx, ctx.companyId, [r.id])).has(r.id);
  const step = decisionFor(route, p.side, { hasSupervisor: p.hasSupervisor, endorsed, askedBySupervisor: !!by && by === p.supervisorId });
  if (!step) throw new Error(route === 'hr' ? 'HR decides leave in your company' : endorsed ? 'You have signed this off; HR approves it next' : 'Their supervisor decides this leave first');
  // Supervisor sign-off: the leave stays pending and goes to HR.
  if (step === 'endorse' && v.approve) {
    await endorse(tx, ctx.companyId, r.id, ctx.membershipId);
    await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: 'hr.leave_endorsed', entity: 'hr_leave_requests', entityId: r.id, data: { summary: [`Signed off ${r.days} days leave from ${r.fromDate}; HR approves next`] }, requestId: ctx.requestId });
    return { ok: true as const, step: 'endorsed' as const };
  }
  await tx.update(hrLeaveRequests).set({ status: v.approve ? 'approved' : 'rejected', decidedBy: ctx.membershipId, decidedAt: new Date(), decisionNote: v.note || null }).where(eq(hrLeaveRequests.id, r.id));
  await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: v.approve ? 'hr.leave_approved' : 'hr.leave_rejected', entity: 'hr_leave_requests', entityId: r.id, data: { summary: [`${v.approve ? 'Approved' : 'Rejected'} ${r.days} days leave from ${r.fromDate}`] }, requestId: ctx.requestId });
  return { ok: true as const, step: v.approve ? ('approved' as const) : ('rejected' as const) };
}

function addDays(date: string, n: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
