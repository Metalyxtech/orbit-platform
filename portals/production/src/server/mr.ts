import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { ActionContext, SessionContext } from '@orbit/core';
import { assertNotHeld, processThread } from '@orbit/core/holds';
import { mainStoreItems } from '@orbit/core/stock-bridge';
import { itemKey } from '@orbit/core/stock-import';
import { deliverToProduction, purchaseOn, purchaseStatus, raisePurchase, type SupplyUpdate } from '@orbit/core/supply';
import { prodIssues, prodMaterials, prodMatRequests, prodReceipts, prodWorkOrders, type MrLine, type MrStatus, type Tx } from '@orbit/db';
import { fmtQty, MR_STATUS, mrApproversOf, roleLabel, type MrApprover } from '../config';
import { availability, blendCosts, priceIssue, r3, stockIn, stockOut, storeItems, unitCosts } from './stock';
import { asStockNames } from '../stock-match';
import { hiddenIds, projectOfWo } from './scope';
import { hasRole, loadConfig, lockWo, logEvent, myRole, peopleById, requireRole, today } from './shared';

// Material requests (MR). The supervisor asks for material on a work order; the production store
// keeper issues what the production store has and asks for the rest. The production engineer and
// then the production manager approve; the request goes to Purchase (main store or buying). When
// the material arrives in the production store, the store keeper issues it to the work order.

type Mr = typeof prodMatRequests.$inferSelect;
const OPEN: MrStatus[] = ['store', 'engineer', 'manager', 'purchase', 'ready'];
const left = (l: MrLine) => r3(l.qty - l.issued);

async function lockMr(tx: Tx, ctx: SessionContext, id: string) {
  const [m] = await tx
    .select()
    .from(prodMatRequests)
    .where(and(eq(prodMatRequests.id, id), eq(prodMatRequests.companyId, ctx.companyId)))
    .for('update');
  if (!m) throw new Error('Material request not found');
  await assertNotHeld(tx, ctx.companyId, 'mat_request', m.id, m.number);
  return m;
}
async function save(tx: Tx, id: string, set: Partial<typeof prodMatRequests.$inferInsert>) {
  await tx
    .update(prodMatRequests)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(prodMatRequests.id, id));
}
/** The lines sent to Purchase, in the order Purchase knows them. */
const buyIndex = (lines: MrLine[]) => lines.map((l, i) => (l.toBuy > 0 ? i : -1)).filter((i) => i >= 0);

// ---------- raise ----------

const createInput = z.object({
  workOrderId: z.uuid(),
  lines: z
    .array(
      z.object({ materialId: z.uuid().nullable(), item: z.string().trim().min(1, 'Name every item').max(200), unit: z.string().trim().min(1).max(20), qty: z.number().positive('Enter a quantity') }),
    )
    .min(1, 'Add at least one item')
    .max(100),
  note: z.string().trim().max(500).optional(),
});

/** The supervisor (or engineer / manager) asks the production store for material on a work order. */
export async function createMr(tx: Tx, ctx: ActionContext, raw: z.input<typeof createInput>) {
  const v = createInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'supervisor', 'engineer', 'manager');
  const wo = await lockWo(tx, ctx, v.workOrderId);
  if (!['released', 'in_progress'].includes(wo.status)) throw new Error('Material is requested for a released work order');
  const mats = await tx.select().from(prodMaterials).where(eq(prodMaterials.workOrderId, wo.id));
  for (const l of v.lines) if (l.materialId && !mats.some((m) => m.id === l.materialId)) throw new Error('Material not found on this work order');
  // Lines typed by hand (not from the work order's list) are saved as the store writes the item.
  const free = v.lines.filter((l) => !l.materialId);
  const named = free.length ? asStockNames(await storeItems(tx, ctx), free) : [];
  const lines = v.lines.map((l) => (l.materialId ? l : named[free.indexOf(l)]));
  const mr = await newMr(tx, ctx, wo.id, lines, v.note || null);
  await logEvent(tx, ctx, wo.id, `${mr.number}: material requested from the production store (${lines.map((l) => `${l.item} ${fmtQty(l.qty)} ${l.unit}`).join(', ')})`, 'production.mr.create');
  return mr;
}

/** Saves a new request (no role check: callers check). */
async function newMr(tx: Tx, ctx: ActionContext, workOrderId: string, raw: { materialId: string | null; item: string; unit: string; qty: number }[], note: string | null) {
  const [{ n }] = await tx.select({ n: count() }).from(prodMatRequests).where(eq(prodMatRequests.companyId, ctx.companyId));
  const number = `MR-${String(n + 1).padStart(4, '0')}`;
  const lines: MrLine[] = raw.map((l) => ({ materialId: l.materialId, item: l.item, unit: l.unit, qty: l.qty, issued: 0, toBuy: 0, received: 0 }));
  const [mr] = await tx.insert(prodMatRequests).values({ companyId: ctx.companyId, number, workOrderId, lines, note, requestedBy: ctx.membershipId }).returning({ id: prodMatRequests.id });
  return { id: mr.id, number };
}

/** Quantity per work-order material already asked on open requests and not yet issued. */
export async function pendingByMaterial(tx: Tx, workOrderId: string) {
  const open = await tx.select({ lines: prodMatRequests.lines }).from(prodMatRequests).where(and(eq(prodMatRequests.workOrderId, workOrderId), inArray(prodMatRequests.status, OPEN)));
  const out = new Map<string, number>();
  for (const m of open) for (const l of m.lines) if (l.materialId) out.set(l.materialId, r3((out.get(l.materialId) ?? 0) + left(l)));
  return out;
}

/**
 * The store could not cover these lines from the production store: raise a request for the
 * balance and send it on at once (main store when it has it all, else the buying approvals /
 * Purchase). Used by "Issue to floor".
 */
export async function requestShortfall(tx: Tx, ctx: ActionContext, workOrderId: string, lines: { materialId: string; item: string; unit: string; qty: number }[], note: string | null) {
  const mr = await newMr(tx, ctx, workOrderId, lines, note);
  await logEvent(tx, ctx, workOrderId, `${mr.number}: shortfall from the production store (${lines.map((l) => `${l.item} ${fmtQty(l.qty)} ${l.unit}`).join(', ')})`, 'production.mr.create');
  return { ...mr, ...(await sendOn(tx, ctx, mr.id, note)) };
}

/** Sends what is still to issue on a store request onwards: the main store when it has it all, else buying. */
async function sendOn(tx: Tx, ctx: ActionContext, id: string, note: string | null) {
  const [m] = await tx.select({ lines: prodMatRequests.lines }).from(prodMatRequests).where(eq(prodMatRequests.id, id));
  const main = await mainStock(tx, ctx.companyId);
  const fromMain = m.lines.every((l) => left(l) <= 1e-9 || main(l.item, l.unit) >= left(l) - 1e-9);
  const res = fromMain && (await purchaseOn(tx, ctx.companyId)) ? await askMainStore(tx, ctx, { id, note: note ?? undefined }) : await askPurchase(tx, ctx, { id, note: note ?? undefined });
  return { status: res.status, route: res.status === 'purchase' ? (fromMain ? ('main' as const) : ('purchase' as const)) : ('approval' as const) };
}

const issueAskInput = z.object({ id: z.uuid(), qty: z.array(z.number().min(0)).max(100), note: z.string().trim().max(500).optional() });

/** On a store request: issues what is entered from the production store, then sends the balance on. */
export async function issueAndRequest(tx: Tx, ctx: ActionContext, raw: z.input<typeof issueAskInput>) {
  const v = issueAskInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  if (v.qty.some((q) => q > 0)) await issueMr(tx, ctx, { id: v.id, qty: v.qty });
  const [m] = await tx.select({ status: prodMatRequests.status, lines: prodMatRequests.lines }).from(prodMatRequests).where(and(eq(prodMatRequests.id, v.id), eq(prodMatRequests.companyId, ctx.companyId)));
  if (!m) throw new Error('Material request not found');
  if (m.status !== 'store' || m.lines.every((l) => left(l) <= 1e-9)) return { status: m.status, route: null };
  return sendOn(tx, ctx, v.id, v.note || null);
}

// ---------- production store ----------

const issueInput = z.object({ id: z.uuid(), qty: z.array(z.number().min(0)).max(100) });

/** The store issues from the production store stock to the work order. */
export async function issueMr(tx: Tx, ctx: ActionContext, raw: z.input<typeof issueInput>) {
  const v = issueInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  const mr = await lockMr(tx, ctx, v.id);
  if (!['store', 'ready', 'purchase'].includes(mr.status)) throw new Error(`${mr.number} is ${MR_STATUS[mr.status].label.toLowerCase()}`);
  const wo = await lockWo(tx, ctx, mr.workOrderId);
  const lines = mr.lines.map((l) => ({ ...l }));
  const done: string[] = [];
  const cost = await unitCosts(tx, ctx.companyId);
  for (const [i, l] of lines.entries()) {
    const q = r3(v.qty[i] ?? 0);
    if (q <= 0) continue;
    if (q > left(l) + 1e-9) throw new Error(`${l.item}: only ${fmtQty(left(l))} ${l.unit} still to issue`);
    await stockOut(tx, ctx, { item: l.item, qty: q, unit: l.unit }, `${mr.number} / ${wo.number}`, 'Issued to work order');
    if (l.materialId) {
      const [m] = await tx.select().from(prodMaterials).where(eq(prodMaterials.id, l.materialId));
      if (m) {
        await tx
          .update(prodMaterials)
          .set({ issuedQty: r3(m.issuedQty + q) })
          .where(eq(prodMaterials.id, m.id));
        const [is] = await tx.insert(prodIssues).values({ companyId: ctx.companyId, workOrderId: wo.id, materialId: m.id, qty: q, note: mr.number, byId: ctx.membershipId }).returning({ id: prodIssues.id });
        await priceIssue(tx, ctx.companyId, is.id, cost(l.item, l.unit));
      }
    }
    l.issued = r3(l.issued + q);
    done.push(`${l.item} ${fmtQty(q)} ${l.unit}`);
  }
  if (!done.length) throw new Error('Enter a quantity to issue');
  const all = lines.every((l) => left(l) <= 1e-9);
  const status: MrStatus = all ? 'issued' : mr.status === 'ready' && lines.every((l) => l.received >= l.toBuy - 1e-9) ? 'ready' : mr.status;
  await save(tx, mr.id, { lines, status, returnNote: all ? null : mr.returnNote });
  await logEvent(tx, ctx, wo.id, `${mr.number}: issued from the production store: ${done.join(', ')}${all ? '. Request complete.' : ''}`, 'production.mr.issue');
  return { status };
}

const askInput = z.object({ id: z.uuid(), note: z.string().trim().max(500).optional() });

/** The company's approvers for buying (Company admin > Approval workflows), in order. */
async function approversOf(tx: Tx, companyId: string) {
  return mrApproversOf(await loadConfig(tx, companyId));
}
/** Who approves after `status` (null = it goes to Purchase). A role taken out of the flow meanwhile hands straight on. */
function nextApprover(steps: MrApprover[], status: string): MrApprover | null {
  const i = steps.indexOf(status as MrApprover);
  return i >= 0 ? (steps[i + 1] ?? null) : null;
}

/** Not enough in the production store: the store asks for the rest. The company's approvers approve in order (none = straight to Purchase). */
export async function askPurchase(tx: Tx, ctx: ActionContext, raw: z.input<typeof askInput>) {
  const v = askInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  const mr = await lockMr(tx, ctx, v.id);
  if (mr.status !== 'store') throw new Error(`${mr.number} is ${MR_STATUS[mr.status].label.toLowerCase()}`);
  const lines = mr.lines.map((l) => ({ ...l, toBuy: left(l) }));
  if (!lines.some((l) => l.toBuy > 0)) throw new Error('Everything has been issued already');
  const what = lines
    .filter((l) => l.toBuy > 0)
    .map((l) => `${l.item} ${fmtQty(l.toBuy)} ${l.unit}`)
    .join(', ');
  const first = (await approversOf(tx, ctx.companyId))[0];
  if (!first) {
    const wo = await lockWo(tx, ctx, mr.workOrderId);
    const p = await sendToPurchase(tx, ctx, mr, lines, wo, [mr.note, v.note].filter(Boolean).join(' · ') || null);
    await save(tx, mr.id, { lines, status: 'purchase', returnNote: null, purchaseId: p.id, purchaseRef: p.number });
    await logEvent(tx, ctx, wo.id, `${mr.number}: not in the production store, sent to Purchase as ${p.number} to buy ${what}`, 'production.mr.ask');
    return { status: 'purchase' as const };
  }
  await save(tx, mr.id, { lines, status: first, returnNote: null, engineerId: null, engineerAt: null, managerId: null, managerAt: null });
  await logEvent(tx, ctx, mr.workOrderId, `${mr.number}: not in the production store, sent for approval to buy ${what}${v.note ? ` (${v.note})` : ''}`, 'production.mr.ask');
  return { status: first };
}

/** Raises the purchase request for the lines still to come (toBuy), in Purchase's order. */
async function sendToPurchase(tx: Tx, ctx: ActionContext, mr: Mr, lines: MrLine[], wo: typeof prodWorkOrders.$inferSelect, note: string | null) {
  const idx = buyIndex(lines);
  return raisePurchase(tx, ctx, {
    source: 'production',
    sourceId: mr.id,
    sourceRef: mr.number,
    workOrder: wo.number,
    title: `${wo.number} ${wo.title}: material for production`.slice(0, 200),
    project: (wo.customer || wo.title).slice(0, 200),
    needBy: wo.due ?? today(),
    priority: wo.priority === 'urgent' ? 'Urgent' : 'Normal',
    salesOrderId: projectOfWo(wo),
    note,
    lines: idx.map((i) => ({ description: lines[i].item, qty: lines[i].toBuy, unit: lines[i].unit })),
  });
}

/** What the main store (Purchase) has free, per item name and unit. Empty without Purchase. */
async function mainStock(tx: Tx, companyId: string) {
  const map = new Map((await mainStoreItems(tx, companyId)).map((i) => [itemKey(i.name, i.unit), i.available]));
  return (item: string, unit: string) => map.get(itemKey(item, unit)) ?? 0;
}

/**
 * Everything still to issue is in the main store: the production store keeper sends the request
 * straight to Purchase to issue from there (no buying, so no engineer / manager approval).
 */
export async function askMainStore(tx: Tx, ctx: ActionContext, raw: z.input<typeof askInput>) {
  const v = askInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  const mr = await lockMr(tx, ctx, v.id);
  if (mr.status !== 'store') throw new Error(`${mr.number} is ${MR_STATUS[mr.status].label.toLowerCase()}`);
  const lines = mr.lines.map((l) => ({ ...l, toBuy: left(l) }));
  if (!lines.some((l) => l.toBuy > 0)) throw new Error('Everything has been issued already');
  const main = await mainStock(tx, ctx.companyId);
  const short = lines.filter((l) => l.toBuy > 0 && main(l.item, l.unit) < l.toBuy - 1e-9);
  if (short.length)
    throw new Error(
      `Not enough in the main store: ${short.map((l) => `${l.item} (${fmtQty(main(l.item, l.unit))} of ${fmtQty(l.toBuy)} ${l.unit})`).join(', ')}. Use "Request balance from Purchase" instead.`,
    );
  const wo = await lockWo(tx, ctx, mr.workOrderId);
  const p = await sendToPurchase(tx, ctx, mr, lines, wo, ['Issue from the main store', mr.note, v.note].filter(Boolean).join(' · '));
  await save(tx, mr.id, { lines, status: 'purchase', returnNote: null, purchaseId: p.id, purchaseRef: p.number });
  await logEvent(
    tx,
    ctx,
    wo.id,
    `${mr.number}: requested from the main store as ${p.number}: ${lines
      .filter((l) => l.toBuy > 0)
      .map((l) => `${l.item} ${fmtQty(l.toBuy)} ${l.unit}`)
      .join(', ')}`,
    'production.mr.main',
  );
  return { status: 'purchase' as const, purchase: p.number };
}

// ---------- approvals ----------

const decideInput = z.object({ id: z.uuid(), approve: z.boolean(), note: z.string().trim().max(1000).optional() });

/** The company's approvers in order (engineer, then manager by default). The last approval sends it to Purchase. */
export async function decideMr(tx: Tx, ctx: ActionContext, raw: z.input<typeof decideInput>) {
  const v = decideInput.parse(raw);
  const me = await myRole(tx, ctx);
  const mr = await lockMr(tx, ctx, v.id);
  if (mr.status !== 'engineer' && mr.status !== 'manager') throw new Error(`${mr.number} is not waiting for approval`);
  requireRole(me, mr.status);
  const wo = await lockWo(tx, ctx, mr.workOrderId);
  const who = roleLabel(mr.status);
  if (!v.approve) {
    if (!v.note) throw new Error('Say why, so the store knows what to do');
    await save(tx, mr.id, { status: 'store', returnNote: `${who}: ${v.note}`, lines: mr.lines.map((l) => ({ ...l, toBuy: 0 })) });
    await logEvent(tx, ctx, wo.id, `${mr.number}: ${who.toLowerCase()} sent it back to the store: ${v.note}`, 'production.mr.reject');
    return { status: 'store' as const };
  }
  const signed = mr.status === 'engineer' ? { engineerId: ctx.membershipId, engineerAt: new Date() } : { managerId: ctx.membershipId, managerAt: new Date() };
  const next = nextApprover(await approversOf(tx, ctx.companyId), mr.status);
  if (next) {
    await save(tx, mr.id, { status: next, ...signed });
    await logEvent(tx, ctx, wo.id, `${mr.number}: approved by the ${who.toLowerCase()}${v.note ? ` (${v.note})` : ''}`, 'production.mr.approve');
    return { status: next };
  }
  const p = await sendToPurchase(tx, ctx, mr, mr.lines, wo, [mr.note, v.note].filter(Boolean).join(' · ') || null);
  await save(tx, mr.id, { status: 'purchase', ...signed, purchaseId: p.id, purchaseRef: p.number });
  await logEvent(tx, ctx, wo.id, `${mr.number}: approved by the ${who.toLowerCase()} and sent to Purchase as ${p.number}`, 'production.mr.approve');
  return { status: 'purchase' as const, purchase: p.number };
}

/** The person who raised it, or the manager, withdraws a request that is still open. */
export async function cancelMr(tx: Tx, ctx: ActionContext, raw: { id: string; note: string }) {
  const v = z.object({ id: z.uuid(), note: z.string().trim().min(2, 'Say why').max(500) }).parse(raw);
  const me = await myRole(tx, ctx);
  const mr = await lockMr(tx, ctx, v.id);
  if (!['store', 'engineer', 'manager'].includes(mr.status)) throw new Error('Only a request that has not gone to Purchase can be cancelled');
  if (mr.requestedBy !== ctx.membershipId && !hasRole(me, 'manager')) throw new Error('Only the person who asked, or the production manager, can cancel it');
  await save(tx, mr.id, { status: 'cancelled', returnNote: v.note });
  await logEvent(tx, ctx, mr.workOrderId, `${mr.number}: cancelled (${v.note})`, 'production.mr.cancel');
  return { ok: true as const };
}

// ---------- deliveries from Purchase ----------

const deliveryInput = z.object({
  id: z.uuid(),
  deliveryNote: z.string().trim().min(1, 'Enter the delivery note number').max(80),
  supplier: z.string().trim().max(200).optional(),
  condition: z.enum(['Good', 'Damaged', 'Short']),
  docsOk: z.boolean(),
  /** Per line sent to Purchase, in order. */
  qty: z.array(z.number().min(0)).max(100),
});

/**
 * Goods bought for this request arrived at the shop floor: the production store records the
 * delivery (it reaches Purchase's goods receipt, and QC when used). Stock is booked once accepted.
 */
export async function recordDelivery(tx: Tx, ctx: ActionContext, raw: z.input<typeof deliveryInput>) {
  const v = deliveryInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  const mr = await lockMr(tx, ctx, v.id);
  if (mr.status !== 'purchase' || !mr.purchaseId) throw new Error(`${mr.number} is not waiting for goods from Purchase`);
  const idx = buyIndex(mr.lines);
  if (v.qty.length !== idx.length || v.qty.every((q) => q <= 0)) throw new Error('Enter the quantity received');
  const res = await deliverToProduction(tx, ctx, { purchaseId: mr.purchaseId, deliveryNote: v.deliveryNote, condition: v.condition, docsOk: v.docsOk, qty: v.qty });
  const [{ n }] = await tx.select({ n: count() }).from(prodReceipts).where(eq(prodReceipts.companyId, ctx.companyId));
  const number = `GR-${String(n + 1).padStart(4, '0')}`;
  const [rc] = await tx
    .insert(prodReceipts)
    .values({
      companyId: ctx.companyId,
      number,
      mrId: mr.id,
      purchaseId: mr.purchaseId,
      reference: v.deliveryNote,
      supplier: v.supplier || null,
      lines: idx.map((i, k) => ({ item: mr.lines[i].item, qty: v.qty[k], unit: mr.lines[i].unit })).filter((l) => l.qty > 0),
      status: 'qc',
      note: `Delivery for ${res.ref}`,
      byId: ctx.membershipId,
    })
    .returning({ id: prodReceipts.id });
  await logEvent(tx, ctx, mr.workOrderId, `${mr.number}: delivery ${v.deliveryNote} received at the production store against ${res.ref} (${number})`, 'production.mr.delivery');
  return { receiptId: rc.id, number };
}

/** Purchase reports progress (through @orbit/core/supply). */
export async function onSupplyUpdate(tx: Tx, ctx: ActionContext, u: SupplyUpdate) {
  const mr = await lockMr(tx, ctx, u.sourceId);
  if (u.kind === 'po') {
    await logEvent(tx, ctx, mr.workOrderId, `${mr.number}: Purchase issued ${u.ref}${u.note ? ` (${u.note})` : ''}`);
    return;
  }
  if (u.kind === 'rejected') {
    await save(tx, mr.id, {
      status: 'store',
      returnNote: `Purchase rejected ${mr.purchaseRef ?? ''}: ${u.note ?? 'no reason given'}`,
      purchaseId: null,
      purchaseRef: null,
      lines: mr.lines.map((l) => ({ ...l, toBuy: 0 })),
    });
    await logEvent(tx, ctx, mr.workOrderId, `${mr.number}: Purchase rejected the request${u.note ? `: ${u.note}` : ''}`);
    return;
  }
  // issued (from the main store) or received (bought, accepted): into the production store.
  // Purchase reports totals per line; only what is new since the last report is booked.
  const idx = buyIndex(mr.lines);
  const lines = mr.lines.map((l) => ({ ...l }));
  const arrived: { item: string; qty: number; unit: string; cost: number | null }[] = [];
  idx.forEach((i, k) => {
    const l = lines[i];
    const main = l.fromMain ?? 0;
    const q = r3(Math.max(0, (u.qty[k] ?? 0) - (u.kind === 'issued' ? main : l.received - main)));
    if (q <= 0) return;
    if (u.kind === 'issued') l.fromMain = r3(main + q);
    l.received = r3(l.received + q);
    arrived.push({ item: l.item, qty: q, unit: l.unit, cost: u.unitCost?.[k] ?? null });
  });
  const where = u.kind === 'issued' ? 'from the main store' : u.receivedAt === 'purchase' ? 'from the purchase store' : 'at the production store';
  await stockIn(tx, ctx, arrived, `${mr.number} / ${u.ref}`, u.kind === 'issued' ? 'Issued from the main store' : `Purchase ${u.ref}`);
  // What it cost (main store average, or the price paid) prices the issue to the work order for the project cost report.
  await blendCosts(tx, ctx.companyId, arrived);
  // Everything asked for has arrived: ready to issue. Otherwise Purchase is still buying the rest.
  const complete = lines.every((l) => l.received >= l.toBuy - 1e-9);
  await save(tx, mr.id, { lines, status: complete ? 'ready' : 'purchase' });
  if (u.kind === 'received')
    await tx
      .update(prodReceipts)
      .set({ status: 'accepted' })
      .where(and(eq(prodReceipts.mrId, mr.id), eq(prodReceipts.status, 'qc')));
  await logEvent(
    tx,
    ctx,
    mr.workOrderId,
    `${mr.number}: material arrived ${where} (${arrived.map((a) => `${a.item} ${fmtQty(a.qty)} ${a.unit}`).join(', ') || 'nothing new'}). ${complete ? 'Ready to issue.' : 'Issue it; Purchase is buying the rest.'}`,
  );
}

// ---------- reading ----------

export type MrFilter = 'action' | 'open' | 'all';

function actsOn(me: string, s: MrStatus) {
  if (s === 'store' || s === 'ready') return hasRole(me as never, 'store');
  if (s === 'engineer') return hasRole(me as never, 'engineer');
  if (s === 'manager') return hasRole(me as never, 'manager');
  return false;
}

export async function listMrs(tx: Tx, ctx: SessionContext, opts: { filter?: MrFilter; workOrderId?: string } = {}) {
  const me = await myRole(tx, ctx);
  const rows = await tx
    .select({ m: prodMatRequests, wo: prodWorkOrders.number, woTitle: prodWorkOrders.title })
    .from(prodMatRequests)
    .innerJoin(prodWorkOrders, eq(prodWorkOrders.id, prodMatRequests.workOrderId))
    .where(and(eq(prodMatRequests.companyId, ctx.companyId), opts.workOrderId ? eq(prodMatRequests.workOrderId, opts.workOrderId) : undefined))
    .orderBy(desc(prodMatRequests.createdAt))
    .limit(300);
  const people = await peopleById(
    tx,
    rows.map((r) => r.m.requestedBy),
  );
  const hidden = await hiddenIds(tx, ctx);
  return rows
    .filter((r) => !hidden.has(r.m.id))
    .map(({ m, wo, woTitle }) => ({
      id: m.id,
      number: m.number,
      workOrderId: m.workOrderId,
      wo,
      woTitle,
      status: m.status,
      items: m.lines.map((l) => `${l.item} ${fmtQty(l.qty)} ${l.unit}`).join(', '),
      by: people.get(m.requestedBy) ?? '',
      purchaseRef: m.purchaseRef,
      returnNote: m.returnNote,
      actionable: actsOn(me, m.status),
      at: m.createdAt.toISOString(),
      days: Math.max(0, Math.floor((Date.now() - m.updatedAt.getTime()) / 864e5)),
    }))
    .filter((r) => (opts.filter === 'action' ? r.actionable : opts.filter === 'open' ? OPEN.includes(r.status) : true));
}
export type MrRow = Awaited<ReturnType<typeof listMrs>>[number];

export async function mrDetail(tx: Tx, ctx: SessionContext, id: string) {
  const me = await myRole(tx, ctx);
  const [m] = await tx
    .select()
    .from(prodMatRequests)
    .where(and(eq(prodMatRequests.id, id), eq(prodMatRequests.companyId, ctx.companyId)));
  if (!m) return null;
  if ((await hiddenIds(tx, ctx)).has(m.id)) return null; // another team's project
  const [wo] = await tx.select().from(prodWorkOrders).where(eq(prodWorkOrders.id, m.workOrderId));
  const avail = await availability(tx, ctx.companyId);
  const main = await mainStock(tx, ctx.companyId);
  const people = await peopleById(tx, [m.requestedBy, m.engineerId, m.managerId]);
  const purchase = m.purchaseId ? await purchaseStatus(tx, ctx.companyId, m.purchaseId) : null;
  const receipts = await tx.select().from(prodReceipts).where(eq(prodReceipts.mrId, m.id)).orderBy(desc(prodReceipts.createdAt));
  const idx = buyIndex(m.lines);
  const steps = await approversOf(tx, ctx.companyId);
  const seeCost = hasRole(me, 'manager', 'gm');
  const cost = await unitCosts(tx, ctx.companyId);
  return {
    me,
    mr: {
      id: m.id,
      number: m.number,
      status: m.status,
      note: m.note,
      returnNote: m.returnNote,
      by: people.get(m.requestedBy) ?? '',
      engineer: m.engineerId ? { name: people.get(m.engineerId) ?? '', at: m.engineerAt?.toISOString() ?? null } : null,
      manager: m.managerId ? { name: people.get(m.managerId) ?? '', at: m.managerAt?.toISOString() ?? null } : null,
      purchaseRef: m.purchaseRef,
      at: m.createdAt.toISOString(),
      /** Who approves after the current approver (null = Purchase), and the company's approvers in order (none = straight to Purchase). */
      next: nextApprover(steps, m.status),
      steps,
    },
    wo: { id: wo.id, number: wo.number, title: wo.title, status: wo.status },
    lines: m.lines.map((l) => ({ ...l, left: left(l), available: avail(l.item, l.unit), inMain: main(l.item, l.unit), unitCost: seeCost ? cost(l.item, l.unit) : null })),
    /** Cost and the approval route are shown to the production manager, GM and admin only. */
    seeCost,
    seeFlow: seeCost,
    /** Lines Purchase is supplying, in Purchase's order (for recording a delivery). */
    buyLines: idx.map((i) => ({ item: m.lines[i].item, unit: m.lines[i].unit, toBuy: m.lines[i].toBuy, received: m.lines[i].received })),
    purchase,
    purchaseUsed: await purchaseOn(tx, ctx.companyId),
    receipts: receipts.map((r) => ({ id: r.id, number: r.number, reference: r.reference, status: r.status, at: r.createdAt.toISOString() })),
    /** GM hold and comments. */
    control: await processThread(tx, ctx, 'mat_request', m.id),
    can: {
      // While Purchase is still buying, whatever has already arrived can be issued.
      issue: (m.status === 'store' || m.status === 'ready' || (m.status === 'purchase' && m.lines.some((l) => l.received > 0 && l.issued < l.qty - 1e-9))) && hasRole(me, 'store', 'manager'),
      ask: m.status === 'store' && hasRole(me, 'store', 'manager'),
      // The production store is short and the main store has all that is still to issue: ask it from there, without buying approvals.
      fromMain:
        m.status === 'store' &&
        hasRole(me, 'store', 'manager') &&
        m.lines.some((l) => left(l) > avail(l.item, l.unit) + 1e-9) &&
        m.lines.every((l) => left(l) <= 1e-9 || main(l.item, l.unit) >= left(l) - 1e-9),
      approve: (m.status === 'engineer' && hasRole(me, 'engineer')) || (m.status === 'manager' && hasRole(me, 'manager')),
      deliver: m.status === 'purchase' && !!purchase?.receiving && hasRole(me, 'store', 'manager'),
      cancel: ['store', 'engineer', 'manager'].includes(m.status) && (m.requestedBy === ctx.membershipId || hasRole(me, 'manager')),
      docs: hasRole(me, 'store', 'manager'),
    },
  };
}
export type MrDetail = NonNullable<Awaited<ReturnType<typeof mrDetail>>>;

/** Open requests per work order (for the work order page). */
export async function openForWos(tx: Tx, ids: string[]) {
  if (!ids.length) return [];
  return tx
    .select({ id: prodMatRequests.id, workOrderId: prodMatRequests.workOrderId, status: prodMatRequests.status })
    .from(prodMatRequests)
    .where(and(inArray(prodMatRequests.workOrderId, ids), inArray(prodMatRequests.status, OPEN)));
}

/** Names a material request for GM process control. */
export async function describeMr(tx: Tx, companyId: string, id: string) {
  const [r] = await tx
    .select({ number: prodMatRequests.number, wo: prodWorkOrders.number })
    .from(prodMatRequests)
    .innerJoin(prodWorkOrders, eq(prodWorkOrders.id, prodMatRequests.workOrderId))
    .where(and(eq(prodMatRequests.id, id), eq(prodMatRequests.companyId, companyId)));
  return r ? { ref: r.number, title: `Material for ${r.wo}`, href: `/production/mr?id=${id}` } : null;
}

/** A material request belongs to its work order (a GM stop there stops the request too). */
export async function mrParents(tx: Tx, companyId: string, id: string) {
  const [r] = await tx
    .select({ wo: prodMatRequests.workOrderId })
    .from(prodMatRequests)
    .where(and(eq(prodMatRequests.id, id), eq(prodMatRequests.companyId, companyId)));
  return r ? [{ entity: 'work_order' as const, id: r.wo }] : [];
}

/**
 * A work order's material requests with their lines and, when the company uses Purchase, where
 * each purchase stands (request and PO number, stage). For the work-order page.
 */
export async function supplyForWo(tx: Tx, ctx: SessionContext, workOrderId: string) {
  const rows = await tx
    .select()
    .from(prodMatRequests)
    .where(and(eq(prodMatRequests.companyId, ctx.companyId), eq(prodMatRequests.workOrderId, workOrderId)))
    .orderBy(desc(prodMatRequests.createdAt));
  const people = await peopleById(
    tx,
    rows.map((r) => r.requestedBy),
  );
  const out = [];
  for (const m of rows) {
    const p = m.purchaseId ? await purchaseStatus(tx, ctx.companyId, m.purchaseId) : null;
    out.push({
      id: m.id,
      number: m.number,
      status: m.status,
      by: people.get(m.requestedBy) ?? '',
      at: m.createdAt.toISOString(),
      days: Math.max(0, Math.floor((Date.now() - m.updatedAt.getTime()) / 864e5)),
      returnNote: m.returnNote,
      lines: m.lines.map((l) => ({ item: l.item, unit: l.unit, qty: l.qty, issued: l.issued, toBuy: l.toBuy, received: l.received })),
      purchaseId: m.purchaseId,
      purchaseRef: m.purchaseRef,
      purchase: p ? { number: p.number, stageLabel: p.stageLabel, poNo: p.poNo, receiving: p.receiving } : null,
    });
  }
  return out;
}
export type WoSupply = Awaited<ReturnType<typeof supplyForWo>>[number];

/** Open material requests per status, for the dashboard. */
export async function openMrCounts(tx: Tx, ctx: SessionContext) {
  const rows = await tx
    .select({ status: prodMatRequests.status, workOrderId: prodMatRequests.workOrderId })
    .from(prodMatRequests)
    .where(and(eq(prodMatRequests.companyId, ctx.companyId), inArray(prodMatRequests.status, OPEN)));
  return rows;
}
