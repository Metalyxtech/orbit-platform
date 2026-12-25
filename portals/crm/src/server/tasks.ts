import { and, asc, count, desc, eq, gte, isNotNull, isNull, lt, or } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@orbit/core';
import { crmLeads, crmTasks, type Tx } from '@orbit/db';
import { isBoss, TASK_KINDS } from '../config';
import { leadAccess, myAccess } from './access';
import { lockLead, log, myRole, names, requireRole, seller, today, touched, zoned } from './shared';

/** Follow-ups about a buyer this person may open, and ones about no buyer. Needs crmLeads left-joined. */
const about = async (tx: Tx, ctx: SessionContext) => { const seen = leadAccess(await myAccess(tx, ctx)); return seen && or(isNull(crmTasks.leadId), seen); };

const input = z.object({
  leadId: z.uuid().nullish().or(z.literal('')).transform((v) => v || null),
  kind: z.enum(['call', 'visit', 'meeting', 'task']),
  title: z.string().trim().max(200).optional(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time'),
  ownerId: z.uuid().nullish().or(z.literal('')).transform((v) => v || null),
});
export async function create(tx: Tx, ctx: SessionContext, raw: z.input<typeof input>) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager');
  const v = input.parse(raw);
  const lead = v.leadId ? await lockLead(tx, ctx, me, v.leadId) : null;
  if (v.kind === 'visit' && !lead) throw new Error('Choose the buyer for the site visit');
  const label = TASK_KINDS.find((k) => k.value === v.kind)!.label;
  const title = v.title || (lead ? `${label}: ${lead.name}` : '');
  if (!title) throw new Error('Write what has to be done');
  const dueAt = zoned(v.day, v.time, ctx.timezone);
  if (dueAt.getTime() < Date.now() - 36e5) throw new Error('Choose a time that has not passed');
  let ownerId = lead?.ownerId ?? ctx.membershipId;
  if (isBoss(me) && v.ownerId) {
    ownerId = (await seller(tx, ctx, v.ownerId, lead?.projectId, lead?.source)).id;
  }
  await tx.insert(crmTasks).values({ companyId: ctx.companyId, leadId: lead?.id ?? null, ownerId, kind: v.kind, title, dueAt });
  if (lead) {
    await log(tx, ctx, lead.id, v.kind, `${label} set for ${dueAt.toLocaleString('en-IN', { timeZone: ctx.timezone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`);
    if (v.kind === 'visit' && (lead.stage === 'new' || lead.stage === 'contacted')) {
      await touched(tx, lead);
      await tx.update(crmLeads).set({ stage: 'visit' }).where(eq(crmLeads.id, lead.id));
    }
  }
  return { ok: true as const };
}

export async function complete(tx: Tx, ctx: SessionContext, raw: { id: string; outcome?: string }) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager');
  const outcome = raw.outcome?.trim().slice(0, 500) || null;
  const id = z.uuid().parse(raw.id);
  const [open] = await tx.select({ id: crmTasks.id }).from(crmTasks).leftJoin(crmLeads, eq(crmLeads.id, crmTasks.leadId)).where(and(eq(crmTasks.companyId, ctx.companyId), eq(crmTasks.id, id), await about(tx, ctx)));
  if (!open) throw new Error('This follow-up is not in your list');
  const [t] = await tx.update(crmTasks).set({ doneAt: new Date(), outcome }).where(and(eq(crmTasks.companyId, ctx.companyId), eq(crmTasks.id, id), isNull(crmTasks.doneAt), isBoss(me) ? undefined : eq(crmTasks.ownerId, ctx.membershipId))).returning();
  if (!t) throw new Error('This follow-up is already done');
  if (t.leadId) {
    await log(tx, ctx, t.leadId, t.kind, `Done: ${t.title}${outcome ? `. ${outcome}` : ''}`);
    const [lead] = await tx.select().from(crmLeads).where(eq(crmLeads.id, t.leadId));
    if (t.kind !== 'task') await touched(tx, lead);
  }
  return { ok: true as const };
}

/** Open follow-ups (all overdue ones and the next 60 days), and what was finished in the last week. */
export async function agenda(tx: Tx, ctx: SessionContext, everyone = false) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager');
  const all = everyone && isBoss(me);
  const rows = await tx.select({ t: crmTasks, lead: crmLeads.name, phoneNorm: crmLeads.phoneNorm }).from(crmTasks).leftJoin(crmLeads, eq(crmLeads.id, crmTasks.leadId))
    .where(and(eq(crmTasks.companyId, ctx.companyId), all ? undefined : eq(crmTasks.ownerId, ctx.membershipId), await about(tx, ctx), or(and(isNull(crmTasks.doneAt), lt(crmTasks.dueAt, new Date(Date.now() + 60 * 864e5))), gte(crmTasks.doneAt, new Date(Date.now() - 7 * 864e5))))).orderBy(asc(crmTasks.dueAt)).limit(500);
  const who = await names(tx, rows.map((r) => r.t.ownerId));
  const day = today(ctx);
  const view = rows.map((r) => ({ ...r.t, lead: r.lead, phoneNorm: r.phoneNorm, owner: who.get(r.t.ownerId) ?? '', day: today(ctx, r.t.dueAt), late: !r.t.doneAt && r.t.dueAt.getTime() < Date.now() }));
  return { me, today: day, all, open: view.filter((t) => !t.doneAt), done: view.filter((t) => t.doneAt).reverse() };
}
export type Agenda = Awaited<ReturnType<typeof agenda>>;
export const overdueCount = async (tx: Tx, ctx: SessionContext) => (await tx.select({ n: count() }).from(crmTasks).leftJoin(crmLeads, eq(crmLeads.id, crmTasks.leadId)).where(and(eq(crmTasks.companyId, ctx.companyId), eq(crmTasks.ownerId, ctx.membershipId), await about(tx, ctx), isNull(crmTasks.doneAt), lt(crmTasks.dueAt, new Date()))))[0].n;
/** Visits finished in a period, per person (targets). */
export async function visitsDone(tx: Tx, ctx: SessionContext, from: Date, to: Date) {
  const rows = await tx.select({ id: crmTasks.ownerId, n: count() }).from(crmTasks).where(and(eq(crmTasks.companyId, ctx.companyId), eq(crmTasks.kind, 'visit'), isNotNull(crmTasks.doneAt), gte(crmTasks.doneAt, from), lt(crmTasks.doneAt, to))).groupBy(crmTasks.ownerId).orderBy(desc(count()));
  return new Map(rows.map((r) => [r.id, r.n]));
}
