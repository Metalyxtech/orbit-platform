import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit, type ActionContext, type SessionContext } from '@orbit/core';
import { mainStoreItems, type StoreItem } from '@orbit/core/stock-bridge';
import { prodStock, prodStockMoves, type Tx } from '@orbit/db';
import { fmtQty } from '../config';
import { myRole, requireRole } from './shared';

// Production store stock: what is physically in the shop-floor store, per item name and unit.
// Material comes IN from the main store (Purchase), purchases delivered to the shop floor and
// direct receipts; it goes OUT when the store issues it to a work order.

export const r3 = (v: number) => Math.round(v * 1000) / 1000;
const key = (name: string, unit: string) => `${name.trim().toLowerCase()}|${unit.trim().toLowerCase()}`;

/** Finds (and locks) the stock row for an item, creating it when asked. */
export async function stockRow(tx: Tx, companyId: string, name: string, unit: string, create: boolean) {
  const [row] = await tx
    .select()
    .from(prodStock)
    .where(and(eq(prodStock.companyId, companyId), sql`lower(${prodStock.name}) = lower(${name.trim()})`, sql`lower(${prodStock.unit}) = lower(${unit.trim()})`))
    .for('update');
  if (row || !create) return row ?? null;
  const [made] = await tx.insert(prodStock).values({ companyId, name: name.trim(), unit: unit.trim() }).returning();
  return made;
}

/** Books material into the production store. */
export async function stockIn(tx: Tx, ctx: ActionContext, lines: { item: string; qty: number; unit: string }[], reference: string, note?: string | null) {
  for (const l of lines.filter((x) => x.qty > 0)) {
    const row = (await stockRow(tx, ctx.companyId, l.item, l.unit, true))!;
    const onHand = r3(row.onHand + l.qty);
    await tx.update(prodStock).set({ onHand }).where(eq(prodStock.id, row.id));
    await tx.insert(prodStockMoves).values({ companyId: ctx.companyId, stockId: row.id, type: 'IN', qty: l.qty, balanceAfter: onHand, reference, note: note ?? null, byId: ctx.membershipId });
  }
}

/** Takes material out of the production store (issue to a work order). Throws when there is not enough. */
export async function stockOut(tx: Tx, ctx: ActionContext, l: { item: string; qty: number; unit: string }, reference: string, note?: string | null) {
  const row = await stockRow(tx, ctx.companyId, l.item, l.unit, false);
  const have = row?.onHand ?? 0;
  if (!row || have < l.qty - 1e-9) throw new Error(`${l.item}: only ${fmtQty(have)} ${l.unit} in the production store. Issue what is there and request the rest.`);
  const onHand = r3(have - l.qty);
  await tx.update(prodStock).set({ onHand }).where(eq(prodStock.id, row.id));
  await tx.insert(prodStockMoves).values({ companyId: ctx.companyId, stockId: row.id, type: 'OUT', qty: -l.qty, balanceAfter: onHand, reference, note: note ?? null, byId: ctx.membershipId });
}

/** On-hand quantity per item|unit key, for the store's "available" column. */
export async function availability(tx: Tx, companyId: string) {
  const rows = await tx.select({ name: prodStock.name, unit: prodStock.unit, onHand: prodStock.onHand }).from(prodStock).where(eq(prodStock.companyId, companyId));
  const map = new Map(rows.map((r) => [key(r.name, r.unit), r.onHand]));
  return (item: string, unit: string) => map.get(key(item, unit)) ?? 0;
}

// ---------- unit cost (migration 0050) ----------
// Read and written with plain SQL in a savepoint, so the store keeps working before 0050 has run
// (no cost then). Costs are in the company's cost currency (Costing).

const noCostColumn = (err: unknown) => /unit_cost/.test(String((err as { message?: string })?.message ?? err)) || (err as { code?: string })?.code === '42703';
async function costSafe<T>(tx: Tx, fn: (sp: Tx) => Promise<T>, fallback: T): Promise<T> {
  try {
    return await tx.transaction((sp) => fn(sp as Tx));
  } catch (err) {
    if (noCostColumn(err)) return fallback;
    throw err;
  }
}
const rowsOf = <T>(r: unknown) => ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];

/** Unit cost per item|unit key (items without a cost are left out). */
export async function unitCosts(tx: Tx, companyId: string) {
  const rows = await costSafe(
    tx,
    async (sp) => rowsOf<{ name: string; unit: string; c: string }>(await sp.execute(sql`select name, unit, unit_cost::text as c from prod_stock where company_id = ${companyId}::uuid and unit_cost is not null`)),
    [],
  );
  const map = new Map(rows.map((r) => [key(r.name, r.unit), Number(r.c)]));
  return (item: string, unit: string) => map.get(key(item, unit)) ?? null;
}

/** Sets the unit cost of production store items (opening stock import, store keeper). False before 0050. */
export async function setUnitCosts(tx: Tx, companyId: string, list: { id: string; cost: number }[]) {
  if (!list.length) return true;
  return costSafe(
    tx,
    async (sp) => {
      const values = sql.join(
        list.map((l) => sql`(${l.id}::uuid, ${String(l.cost)}::numeric)`),
        sql`, `,
      );
      await sp.execute(sql`update prod_stock as s set unit_cost = v.c from (values ${values}) as v(id, c) where s.id = v.id and s.company_id = ${companyId}::uuid`);
      return true;
    },
    false,
  );
}

/**
 * Material that came in at a known cost (from the main store, or bought): the item's cost becomes the
 * average of what was already there and what came in. Call after stockIn. No cost known = unchanged.
 */
export async function blendCosts(tx: Tx, companyId: string, lines: { item: string; unit: string; qty: number; cost: number | null }[]) {
  const priced = lines.filter((l) => l.cost != null && l.cost > 0 && l.qty > 0);
  if (!priced.length) return;
  const now = await unitCosts(tx, companyId);
  const list: { id: string; cost: number }[] = [];
  for (const l of priced) {
    const row = await stockRow(tx, companyId, l.item, l.unit, false);
    if (!row || row.onHand <= 0) continue;
    const before = Math.max(0, r3(row.onHand - l.qty));
    const old = now(l.item, l.unit);
    const cost = old == null || before <= 0 ? l.cost! : (before * old + l.qty * l.cost!) / (before + l.qty);
    list.push({ id: row.id, cost: Math.round(cost * 100) / 100 });
  }
  await setUnitCosts(tx, companyId, list);
}

/** Keeps the cost per unit an issue went out at, for the project cost report. */
export async function priceIssue(tx: Tx, companyId: string, issueId: string, cost: number | null) {
  if (cost == null) return;
  await costSafe(
    tx,
    async (sp) => {
      await sp.execute(sql`update prod_issues set unit_cost = ${String(cost)}::numeric where id = ${issueId}::uuid and company_id = ${companyId}::uuid`);
      return true;
    },
    false,
  );
}

const costInput = z.object({ id: z.uuid(), cost: z.number().min(0, 'Enter a cost of 0 or more').max(1e10) });

/** The store keeper, production manager, GM or admin sets what one unit of an item costs. */
export async function setStockCost(tx: Tx, ctx: ActionContext, raw: z.input<typeof costInput>) {
  const v = costInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'store', 'manager', 'gm');
  const [row] = await tx.select().from(prodStock).where(and(eq(prodStock.id, v.id), eq(prodStock.companyId, ctx.companyId)));
  if (!row) throw new Error('Item not found in the production store');
  const was = (await unitCosts(tx, ctx.companyId))(row.name, row.unit);
  if (!(await setUnitCosts(tx, ctx.companyId, [{ id: row.id, cost: v.cost }]))) throw new Error('Material cost needs a database update. Ask your admin to run the latest migration.');
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'production.stock.cost',
    entity: 'prod_stock',
    entityId: row.id,
    data: { summary: [`Production store: ${row.name} cost per ${row.unit} ${v.cost}${was == null ? '' : ` (was ${was})`}`] },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}

export async function stockList(tx: Tx, ctx: SessionContext) {
  const items = await tx.select().from(prodStock).where(eq(prodStock.companyId, ctx.companyId)).orderBy(prodStock.name);
  const moves = await tx
    .select({ m: prodStockMoves, item: prodStock.name, unit: prodStock.unit })
    .from(prodStockMoves)
    .innerJoin(prodStock, eq(prodStock.id, prodStockMoves.stockId))
    .where(eq(prodStockMoves.companyId, ctx.companyId))
    .orderBy(desc(prodStockMoves.createdAt))
    .limit(60);
  const cost = await unitCosts(tx, ctx.companyId);
  return {
    items: items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, onHand: i.onHand, location: i.location, unitCost: cost(i.name, i.unit) })),
    moves: moves.map(({ m, item, unit }) => ({ id: m.id, item, unit, type: m.type, qty: m.qty, balanceAfter: m.balanceAfter, reference: m.reference, note: m.note, at: m.createdAt.toISOString() })),
  };
}

const adjustInput = z.object({
  item: z.string().trim().min(1, 'Enter the item').max(200),
  unit: z.string().trim().min(1, 'Enter the unit').max(20),
  /** Positive adds (opening stock, found), negative removes (damaged, counted short). */
  qty: z.number().refine((v) => v !== 0, 'Enter a quantity'),
  note: z.string().trim().min(2, 'Say why (e.g. opening stock, stock count)').max(300),
});

/** Opening stock and stock-count corrections by the production store keeper or manager. */
export async function adjustStock(tx: Tx, ctx: ActionContext, raw: z.input<typeof adjustInput>) {
  const v = adjustInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  const row = (await stockRow(tx, ctx.companyId, v.item, v.unit, v.qty > 0))!;
  if (!row) throw new Error(`${v.item} is not in the production store`);
  const onHand = r3(row.onHand + v.qty);
  if (onHand < -1e-9) throw new Error(`${v.item}: only ${fmtQty(row.onHand)} ${row.unit} in stock`);
  await tx.update(prodStock).set({ onHand }).where(eq(prodStock.id, row.id));
  await tx.insert(prodStockMoves).values({ companyId: ctx.companyId, stockId: row.id, type: 'ADJ', qty: v.qty, balanceAfter: onHand, reference: 'Adjustment', note: v.note, byId: ctx.membershipId });
  await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: 'production.stock.adjust', entity: 'prod_stock', entityId: row.id, data: { summary: [`Production store: ${row.name} ${v.qty > 0 ? '+' : ''}${fmtQty(v.qty)} ${row.unit} (${v.note})`] }, requestId: ctx.requestId });
  return { ok: true as const };
}

/** Items in the production store and, with Purchase, the main store: offered when listing a work order's material. */
export async function storeItems(tx: Tx, ctx: SessionContext): Promise<StoreItem[]> {
  const own = await tx.select({ name: prodStock.name, unit: prodStock.unit, onHand: prodStock.onHand }).from(prodStock).where(eq(prodStock.companyId, ctx.companyId)).orderBy(prodStock.name).limit(3000);
  return [...own.map((r) => ({ name: r.name, unit: r.unit, available: r.onHand, store: 'production' as const })), ...(await mainStoreItems(tx, ctx.companyId))];
}

/** The production store's items with where they are, for the Purchase stock register (through @orbit/core/stock-bridge). */
export async function productionItems(tx: Tx, companyId: string): Promise<StoreItem[]> {
  const rows = await tx.select().from(prodStock).where(eq(prodStock.companyId, companyId)).orderBy(prodStock.name).limit(5000);
  return rows.map((r) => ({ name: r.name, unit: r.unit, available: r.onHand, store: 'production' as const, location: r.location }));
}
