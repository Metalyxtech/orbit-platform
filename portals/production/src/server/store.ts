import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { ActionContext, SessionContext } from '@orbit/core';
import { prodIssues, prodMaterials, prodWorkOrders, type Tx } from '@orbit/db';
import { fmtQty } from '../config';
import { loadConfig, lockWo, logEvent, myRole, requireRole } from './shared';
import { availability, priceIssue, r3, stockIn, stockOut, unitCosts } from './stock';
import { pendingByMaterial, requestShortfall } from './mr';
import { hiddenIds } from './scope';
import { syncSalesOrder } from './sales-link';

// Store: issues materials against a work order's bill of materials from the production store stock
// (a negative quantity is a return) and dispatches finished work orders.

const issueInput = z.object({
  workOrderId: z.uuid(),
  lines: z.array(z.object({ materialId: z.uuid(), qty: z.number().min(-1e9).max(1e9) })).min(1).max(200),
  note: z.string().trim().max(500).optional(),
});

export async function issueMaterials(tx: Tx, ctx: ActionContext, raw: z.input<typeof issueInput>) {
  const v = issueInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  const wo = await lockWo(tx, ctx, v.workOrderId);
  if (!['released', 'in_progress', 'final_qc'].includes(wo.status)) throw new Error('Materials are issued only to a released work order');
  const lines = v.lines.filter((l) => l.qty !== 0);
  if (!lines.length) throw new Error('Enter a quantity to issue');
  const mats = await tx.select().from(prodMaterials).where(and(eq(prodMaterials.workOrderId, wo.id), inArray(prodMaterials.id, lines.map((l) => l.materialId))));
  const cfg = await loadConfig(tx, ctx.companyId);
  const cost = await unitCosts(tx, ctx.companyId);
  const done: string[] = [];
  for (const l of lines) {
    const m = mats.find((x) => x.id === l.materialId);
    if (!m) throw new Error('Material not found on this work order');
    const next = m.issuedQty + l.qty;
    if (next < -1e-9) throw new Error(`${m.item}: cannot return more than was issued (${fmtQty(m.issuedQty)} ${m.unit})`);
    if (next > m.qty * (1 + cfg.overrunPct / 100) + 1e-9) throw new Error(`${m.item}: ${fmtQty(next)} ${m.unit} is more than planned (${fmtQty(m.qty)}, +${cfg.overrunPct}%)`);
    // Issues come out of the production store stock; returns go back into it.
    if (l.qty > 0) await stockOut(tx, ctx, { item: m.item, qty: l.qty, unit: m.unit }, wo.number, v.note || 'Issued to work order');
    else await stockIn(tx, ctx, [{ item: m.item, qty: -l.qty, unit: m.unit }], wo.number, v.note || 'Returned from the work order');
    await tx.update(prodMaterials).set({ issuedQty: next }).where(eq(prodMaterials.id, m.id));
    const [is] = await tx.insert(prodIssues).values({ companyId: ctx.companyId, workOrderId: wo.id, materialId: m.id, qty: l.qty, note: v.note || null, byId: ctx.membershipId }).returning({ id: prodIssues.id });
    await priceIssue(tx, ctx.companyId, is.id, cost(m.item, m.unit));
    done.push(`${m.item} ${l.qty > 0 ? '' : 'returned '}${fmtQty(Math.abs(l.qty))} ${m.unit}`);
  }
  await logEvent(tx, ctx, wo.id, `Material issued: ${done.join(', ')}${v.note ? ` (${v.note})` : ''}`, 'production.store.issue');
  return { ok: true as const };
}

const floorInput = z.object({
  workOrderId: z.uuid(),
  /** What the floor needs now, per material (positive). */
  lines: z.array(z.object({ materialId: z.uuid(), qty: z.number().positive().max(1e9) })).min(1, 'Enter a quantity to issue').max(200),
  note: z.string().trim().max(500).optional(),
});

/**
 * Issue to floor: the store keeper enters what the floor needs. What the production store has is
 * issued now; the shortfall becomes a material request sent straight on (main store, or the buying
 * approvals and Purchase), so nobody has to raise it by hand.
 */
export async function issueToFloor(tx: Tx, ctx: ActionContext, raw: z.input<typeof floorInput>) {
  const v = floorInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  const wo = await lockWo(tx, ctx, v.workOrderId);
  if (!['released', 'in_progress', 'final_qc'].includes(wo.status)) throw new Error('Materials are issued only to a released work order');
  const mats = await tx.select().from(prodMaterials).where(and(eq(prodMaterials.workOrderId, wo.id), inArray(prodMaterials.id, v.lines.map((l) => l.materialId))));
  const cfg = await loadConfig(tx, ctx.companyId);
  const avail = await availability(tx, ctx.companyId);
  const pending = await pendingByMaterial(tx, wo.id);
  const issue: { materialId: string; qty: number }[] = [];
  const short: { materialId: string; item: string; unit: string; qty: number }[] = [];
  const seen = new Set<string>();
  for (const l of v.lines) {
    const m = mats.find((x) => x.id === l.materialId);
    if (!m) throw new Error('Material not found on this work order');
    if (seen.has(m.id)) throw new Error(`${m.item} is listed twice`);
    seen.add(m.id);
    const asked = pending.get(m.id) ?? 0;
    const cap = m.qty * (1 + cfg.overrunPct / 100);
    if (m.issuedQty + asked + l.qty > cap + 1e-9)
      throw new Error(`${m.item}: ${fmtQty(l.qty)} ${m.unit} is more than still needed (planned ${fmtQty(m.qty)}, issued ${fmtQty(m.issuedQty)}${asked ? `, ${fmtQty(asked)} already requested` : ''})`);
    const now = r3(Math.min(l.qty, Math.max(0, avail(m.item, m.unit))));
    if (now > 0) issue.push({ materialId: m.id, qty: now });
    const rest = r3(l.qty - now);
    if (rest > 0) short.push({ materialId: m.id, item: m.item, unit: m.unit, qty: rest });
  }
  if (issue.length) await issueMaterials(tx, ctx, { workOrderId: wo.id, lines: issue, note: v.note });
  const request = short.length ? await requestShortfall(tx, ctx, wo.id, short, v.note || null) : null;
  const named = (id: string) => mats.find((x) => x.id === id)!;
  return {
    issued: issue.map((i) => ({ item: named(i.materialId).item, qty: i.qty, unit: named(i.materialId).unit })),
    shortfall: short.map(({ item, qty, unit }) => ({ item, qty, unit })),
    request: request ? { id: request.id, number: request.number, status: request.status, route: request.route } : null,
  };
}

/** Finished goods leave the factory: delivery note / vehicle recorded on the work order. */
export async function dispatch(tx: Tx, ctx: ActionContext, raw: { workOrderId: string; reference: string }) {
  const v = z.object({ workOrderId: z.uuid(), reference: z.string().trim().min(2, 'Enter the delivery note or vehicle number').max(200) }).parse(raw);
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  const wo = await lockWo(tx, ctx, v.workOrderId);
  if (wo.status !== 'completed') throw new Error('Only a finished work order can be dispatched');
  await tx.update(prodWorkOrders).set({ status: 'dispatched', dispatchedAt: new Date(), updatedAt: new Date() }).where(eq(prodWorkOrders.id, wo.id));
  await logEvent(tx, ctx, wo.id, `Dispatched: ${fmtQty(wo.qty)} ${wo.unit}. ${v.reference}`, 'production.wo.dispatch');
  await syncSalesOrder(tx, ctx, wo.salesOrderId);
  return { ok: true as const };
}

/** The store's lists: materials still to issue, and finished work waiting to go out. */
export async function storeWork(tx: Tx, ctx: SessionContext) {
  const hidden = await hiddenIds(tx, ctx);
  const wos = (await tx.select().from(prodWorkOrders).where(and(eq(prodWorkOrders.companyId, ctx.companyId), inArray(prodWorkOrders.status, ['released', 'in_progress', 'final_qc', 'completed'])))).filter((w) => !hidden.has(w.id));
  const mats = wos.length ? await tx.select().from(prodMaterials).where(inArray(prodMaterials.workOrderId, wos.map((w) => w.id))) : [];
  return {
    toIssue: wos
      .filter((w) => w.status !== 'completed')
      .map((w) => ({ id: w.id, number: w.number, title: w.title, due: w.due, priority: w.priority, short: mats.filter((m) => m.workOrderId === w.id && m.issuedQty < m.qty - 1e-9).map((m) => ({ item: m.item, left: m.qty - m.issuedQty, unit: m.unit })) }))
      .filter((w) => w.short.length),
    toDispatch: wos.filter((w) => w.status === 'completed').map((w) => ({ id: w.id, number: w.number, title: w.title, customer: w.customer, qty: w.qty, unit: w.unit, due: w.due })),
  };
}
