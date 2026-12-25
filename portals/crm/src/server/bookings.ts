import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@orbit/core';
import { crmBookings, crmLeads, crmMilestones, crmProjects, crmReceipts, crmUnits, type Tx } from '@orbit/db';
import { canBill, costSheet, DEFAULT_PLAN, splitPlan, unitStatus } from '../config';
import { myAccess, saleAccess } from './access';
import { marketOf, isDuplicate, lockLead, log, myRole, names, nextNumber, requireRole, settings, today } from './shared';
import { lockUnit } from './units';

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date');
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const round = (n: number) => Math.round(n * 100) / 100;

const bookInput = z.object({ unitId: z.uuid(), leadId: z.uuid('Choose the buyer'), parking: z.coerce.number().int().min(0).max(10), discountPct: z.coerce.number().min(0).max(25) });

/** Sells the unit: fixes the price, makes the payment stages and raises the booking amount as the first invoice. */
export async function book(tx: Tx, ctx: SessionContext, raw: z.input<typeof bookInput>) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'manager');
  const v = bookInput.parse(raw);
  const lead = await lockLead(tx, ctx, me, v.leadId);
  const u = await lockUnit(tx, ctx, v.unitId);
  const st = unitStatus(u);
  if (st === 'booked') throw new Error(`${u.unitNo} is already booked`);
  if (st === 'blocked') throw new Error(`${u.unitNo} is not for sale`);
  if (st === 'held' && u.leadId !== lead.id) throw new Error(`${u.unitNo} is on hold for another buyer. Release the hold first.`);
  const [p] = await tx.select().from(crmProjects).where(eq(crmProjects.id, u.projectId));
  const c = costSheet(u, p, await settings(tx, ctx.companyId), v);
  if (c.agreement <= 0) throw new Error('This unit has no price. Set the project rate or the unit price first.');
  const number = await nextNumber(tx, ctx, 'booking');
  let id: string;
  try {
    id = (await tx.transaction((sp) => sp.insert(crmBookings).values({ companyId: ctx.companyId, number, leadId: lead.id, unitId: u.id, ownerId: lead.ownerId, agreementValue: c.agreement, gst: c.gst, stamp: c.stamp, registration: c.registration, discountPct: v.discountPct, parking: v.parking, bookedBy: ctx.membershipId }).returning({ id: crmBookings.id })))[0].id;
  } catch (err) {
    if (isDuplicate(err)) throw new Error(`${u.unitNo} is already booked`);
    throw err;
  }
  const day = today(ctx);
  const invoiceNo = await nextNumber(tx, ctx, 'invoice');
  await tx.insert(crmMilestones).values(splitPlan(p.plan.length ? p.plan : DEFAULT_PLAN, c.agreement, c.gst).map((s) => ({ ...s, companyId: ctx.companyId, bookingId: id, ...(s.position === 0 ? { invoiceNo, invoicedOn: day, dueOn: addDays(day, 7) } : {}) })));
  await tx.update(crmUnits).set({ status: 'booked', leadId: lead.id, heldBy: null, holdUntil: null }).where(eq(crmUnits.id, u.id));
  await tx.update(crmLeads).set({ stage: 'booked', lostReason: null, updatedAt: new Date(), ...(lead.firstContactAt ? {} : { firstContactAt: new Date() }) }).where(eq(crmLeads.id, lead.id));
  const { inr } = await marketOf(tx, ctx.companyId);
  await log(tx, ctx, lead.id, 'unit', `Booked ${u.unitNo}, ${number}, at ${inr(c.agreement)}`);
  return { id };
}

/** Only bookings in the projects and from the property sites this person works with. */
async function checkMine(tx: Tx, ctx: SessionContext, id: string) {
  const [b] = await tx.select({ id: crmBookings.id }).from(crmBookings).innerJoin(crmLeads, eq(crmLeads.id, crmBookings.leadId)).innerJoin(crmUnits, eq(crmUnits.id, crmBookings.unitId)).where(and(eq(crmBookings.companyId, ctx.companyId), eq(crmBookings.id, id), saleAccess(await myAccess(tx, ctx))));
  if (!b) throw new Error('Booking not found');
}

export async function cancel(tx: Tx, ctx: SessionContext, raw: { id: string; reason: string }) {
  requireRole(await myRole(tx, ctx), 'manager');
  const reason = z.string().trim().min(3, 'Write why the booking is cancelled').max(500).parse(raw.reason);
  await checkMine(tx, ctx, z.uuid().parse(raw.id));
  const [b] = await tx.update(crmBookings).set({ status: 'cancelled', cancelReason: reason }).where(and(eq(crmBookings.companyId, ctx.companyId), eq(crmBookings.id, z.uuid().parse(raw.id)), eq(crmBookings.status, 'active'))).returning();
  if (!b) throw new Error('This booking is already cancelled');
  await tx.update(crmUnits).set({ status: 'available', leadId: null, heldBy: null, holdUntil: null }).where(eq(crmUnits.id, b.unitId));
  const [other] = await tx.select({ id: crmBookings.id }).from(crmBookings).where(and(eq(crmBookings.leadId, b.leadId), eq(crmBookings.status, 'active'))).limit(1);
  if (!other) await tx.update(crmLeads).set({ stage: 'negotiation', updatedAt: new Date() }).where(eq(crmLeads.id, b.leadId));
  await log(tx, ctx, b.leadId, 'unit', `Booking ${b.number} cancelled: ${reason}`);
  return { ok: true as const };
}

type Row = typeof crmMilestones.$inferSelect;
export type PayState = 'planned' | 'due' | 'overdue' | 'part' | 'paid';
function stageView(m: Row, paid: number, day: string) {
  const amount = round(m.taxable + m.gst);
  const left = round(amount - paid);
  const state: PayState = !m.invoiceNo ? 'planned' : left <= 0 ? 'paid' : m.dueOn && m.dueOn < day ? 'overdue' : paid > 0 ? 'part' : 'due';
  return { ...m, amount, paid: round(paid), left, state };
}

async function load(tx: Tx, ctx: SessionContext, id?: string) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager', 'accounts');
  const rows = await tx.select({ b: crmBookings, lead: crmLeads, unitNo: crmUnits.unitNo, type: crmUnits.type, area: crmUnits.area, floor: crmUnits.floor, project: crmProjects.name, location: crmProjects.location, reraNo: crmProjects.reraNo }).from(crmBookings)
    .innerJoin(crmLeads, eq(crmLeads.id, crmBookings.leadId)).innerJoin(crmUnits, eq(crmUnits.id, crmBookings.unitId)).innerJoin(crmProjects, eq(crmProjects.id, crmUnits.projectId))
    .where(and(eq(crmBookings.companyId, ctx.companyId), id ? eq(crmBookings.id, id) : undefined, me === 'exec' ? eq(crmLeads.ownerId, ctx.membershipId) : undefined, saleAccess(await myAccess(tx, ctx)))).orderBy(desc(crmBookings.bookedAt)).limit(1000);
  const ids = rows.map((r) => r.b.id);
  const stages = ids.length ? await tx.select().from(crmMilestones).where(inArray(crmMilestones.bookingId, ids)).orderBy(asc(crmMilestones.position)) : [];
  const receipts = stages.length ? await tx.select().from(crmReceipts).where(inArray(crmReceipts.milestoneId, stages.map((s) => s.id))).orderBy(desc(crmReceipts.receivedOn)) : [];
  const paid = new Map<string, number>();
  for (const r of receipts) paid.set(r.milestoneId, (paid.get(r.milestoneId) ?? 0) + r.amount);
  const day = today(ctx);
  return { me, receipts, rows: rows.map((r) => {
    const mine = stages.filter((s) => s.bookingId === r.b.id).map((s) => stageView(s, paid.get(s.id) ?? 0, day));
    const raised = mine.filter((s) => s.invoiceNo);
    const sum = (xs: { left: number }[]) => round(xs.reduce((n, x) => n + Math.max(0, x.left), 0));
    return { ...r.b, buyer: r.lead.name, buyerPhone: r.lead.phone, buyerEmail: r.lead.email, unitNo: r.unitNo, type: r.type, area: r.area, floor: r.floor, project: r.project, location: r.location, reraNo: r.reraNo, stages: mine, total: round(r.b.agreementValue + r.b.gst), paid: round(mine.reduce((n, s) => n + s.paid, 0)), due: r.b.status === 'active' ? sum(raised) : 0, overdue: r.b.status === 'active' ? sum(raised.filter((s) => s.state === 'overdue')) : 0 };
  }) };
}
export async function list(tx: Tx, ctx: SessionContext) {
  const { me, rows } = await load(tx, ctx);
  return { me, rows };
}
export type BookingRow = Awaited<ReturnType<typeof list>>['rows'][number];

export async function detail(tx: Tx, ctx: SessionContext, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const { me, rows, receipts } = await load(tx, ctx, id);
  if (!rows[0]) return null;
  const who = await names(tx, [rows[0].ownerId, rows[0].bookedBy]);
  const s = await settings(tx, ctx.companyId);
  return { me, canBill: canBill(me), booking: rows[0], receipts, owner: rows[0].ownerId ? (who.get(rows[0].ownerId) ?? null) : null, bookedBy: who.get(rows[0].bookedBy) ?? '', seller: { name: s.legalName || ctx.companyName, gstin: s.gstin, address: s.address } };
}
export type BookingDetail = NonNullable<Awaited<ReturnType<typeof detail>>>;

async function lockStage(tx: Tx, ctx: SessionContext, id: string) {
  const [m] = await tx.select().from(crmMilestones).where(and(eq(crmMilestones.companyId, ctx.companyId), eq(crmMilestones.id, z.uuid().parse(id)))).for('update');
  if (!m) throw new Error('Payment stage not found');
  await checkMine(tx, ctx, m.bookingId);
  const [b] = await tx.select({ status: crmBookings.status, leadId: crmBookings.leadId }).from(crmBookings).where(eq(crmBookings.id, m.bookingId));
  if (b.status !== 'active') throw new Error('This booking is cancelled');
  return { m, leadId: b.leadId };
}

/** The stage is reached: it gets an invoice number and a due date. */
export async function raise(tx: Tx, ctx: SessionContext, raw: { id: string; dueOn: string }) {
  requireRole(await myRole(tx, ctx), 'accounts');
  const { m, leadId } = await lockStage(tx, ctx, raw.id);
  const { inr } = await marketOf(tx, ctx.companyId);
  if (m.invoiceNo) throw new Error(`Already invoiced as ${m.invoiceNo}`);
  const day = today(ctx);
  const dueOn = DAY.parse(raw.dueOn);
  if (dueOn < day) throw new Error('The due date cannot be in the past');
  const invoiceNo = await nextNumber(tx, ctx, 'invoice');
  await tx.update(crmMilestones).set({ invoiceNo, invoicedOn: day, dueOn }).where(eq(crmMilestones.id, m.id));
  await log(tx, ctx, leadId, 'money', `Invoice ${invoiceNo} for ${m.name}: ${inr(m.taxable + m.gst)}, due ${dueOn}`);
  return { invoiceNo };
}

const receiptInput = z.object({ milestoneId: z.uuid(), amount: z.coerce.number().positive('Enter the amount received'), mode: z.string().max(40), reference: z.string().trim().max(120).optional(), receivedOn: DAY });
export async function receive(tx: Tx, ctx: SessionContext, raw: z.input<typeof receiptInput>) {
  requireRole(await myRole(tx, ctx), 'accounts');
  const { inr, payModes } = await marketOf(tx, ctx.companyId);
  const v = receiptInput.parse(raw);
  if (!payModes.includes(v.mode)) throw new Error('Choose how it was paid');
  const { m, leadId } = await lockStage(tx, ctx, v.milestoneId);
  if (!m.invoiceNo) throw new Error('Raise the invoice for this stage first');
  if (v.receivedOn > today(ctx)) throw new Error('The payment date cannot be in the future');
  const [{ paid }] = await tx.select({ paid: sql<number>`coalesce(sum(${crmReceipts.amount}), 0)::float8` }).from(crmReceipts).where(eq(crmReceipts.milestoneId, m.id));
  const left = round(m.taxable + m.gst - paid);
  if (round(v.amount) > left) throw new Error(`Only ${inr(left)} is left on ${m.invoiceNo}`);
  await tx.insert(crmReceipts).values({ companyId: ctx.companyId, milestoneId: m.id, amount: round(v.amount), mode: v.mode, reference: v.reference || null, receivedOn: v.receivedOn, byId: ctx.membershipId });
  await log(tx, ctx, leadId, 'money', `${inr(round(v.amount))} received for ${m.invoiceNo} by ${v.mode}`);
  return { ok: true as const };
}
