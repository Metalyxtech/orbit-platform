import { and, desc, eq, inArray, like, ne, sql } from 'drizzle-orm';
import { audit, type ActionContext, type SessionContext } from '@orbit/core';
import { importRowsInput, portalOn, type OpeningAction, type OpeningLine } from '@orbit/core/stock-bridge';
import { duplicateProblems, importReference, isImportReference, itemKey, newImportBatch, summarise, type StockImportBatch, type StockImportResult } from '@orbit/core/stock-import';
import { procMoves, prodStock, prodStockMoves, type Tx } from '@orbit/db';
import { fmtQty } from '../config';
import { myRole, peopleById, requireRole } from './shared';
import { r3, setUnitCosts } from './stock';

// Opening stock for the production store: a new company loads what is on its shop-floor store
// from Excel in one go. The production store keeper uploads here (with or without Purchase); with
// Purchase, the Purchase upload can also send rows here through @orbit/core/stock-bridge. Those
// imports belong to Purchase and are undone there, so one import is never half undone.
// An item already in the store is set to the uploaded quantity (the difference is booked as an
// adjustment); a new item is booked IN. Every ledger line carries the import reference, so the whole
// import can be undone until stock moves.

/** Items match on name and unit, with the unit spelled any common way ("Kgs" = "kg"). */
const key = itemKey;
const PURCHASE = 'procurement';

const chunks = <T>(list: T[], size = 400) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

async function current(tx: Tx, companyId: string, lock: boolean) {
  const q = tx.select().from(prodStock).where(eq(prodStock.companyId, companyId));
  const rows = lock ? await q.for('update') : await q;
  return new Map(rows.map((r) => [key(r.name, r.unit), r]));
}

function plan(
  rows: OpeningLine[],
  have: Awaited<ReturnType<typeof current>>,
): (OpeningAction & {
  row: OpeningLine;
  stock: typeof prodStock.$inferSelect | undefined;
})[] {
  return rows.map((row) => {
    const stock = have.get(key(row.name, row.unit));
    if (!stock)
      return {
        line: row.line,
        kind: 'new',
        action: `New: ${fmtQty(row.qty)} ${row.unit}`,
        row,
        stock,
      };
    if (Math.abs(stock.onHand - row.qty) < 1e-9)
      return {
        line: row.line,
        kind: 'same',
        action: `No change: already ${fmtQty(row.qty)} ${stock.unit}`,
        row,
        stock,
      };
    return {
      line: row.line,
      kind: 'update',
      action: `Update: ${fmtQty(stock.onHand)} → ${fmtQty(row.qty)} ${stock.unit}`,
      row,
      stock,
    };
  });
}

/** What booking these rows would do. */
export async function openingPreview(tx: Tx, companyId: string, rows: OpeningLine[]): Promise<OpeningAction[]> {
  return plan(rows, await current(tx, companyId, false)).map(({ line, kind, action }) => ({ line, kind, action }));
}

/** Books opening stock into the production store under one reference. */
export async function openingBook(tx: Tx, ctx: ActionContext, rows: OpeningLine[], reference: string): Promise<OpeningAction[]> {
  const steps = plan(rows, await current(tx, ctx.companyId, true));
  const fresh = steps.filter((s) => s.kind === 'new');
  const made = new Map<number, string>();
  for (const part of chunks(fresh)) {
    const ids = await tx
      .insert(prodStock)
      .values(
        part.map((s) => ({
          companyId: ctx.companyId,
          name: s.row.name,
          unit: s.row.unit,
          onHand: s.row.qty,
          location: s.row.location,
        })),
      )
      .returning({ id: prodStock.id });
    part.forEach((s, i) => made.set(s.line, ids[i].id));
  }
  const changed = steps.filter((s) => s.kind === 'update' || (s.kind === 'same' && s.row.location && !s.stock!.location));
  for (const part of chunks(changed)) {
    const values = sql.join(
      part.map((s) => sql`(${s.stock!.id}::uuid, ${String(s.row.qty)}::numeric, ${s.row.location}::text)`),
      sql`, `,
    );
    await tx.execute(
      sql`update prod_stock as s set on_hand = v.q, location = coalesce(s.location, v.l) from (values ${values}) as v(id, q, l) where s.id = v.id and s.company_id = ${ctx.companyId}::uuid`,
    );
  }
  const moves = steps
    .filter((s) => s.kind !== 'same')
    .map((s) => ({
      companyId: ctx.companyId,
      stockId: s.kind === 'new' ? made.get(s.line)! : s.stock!.id,
      type: (s.kind === 'new' ? 'IN' : 'ADJ') as 'IN' | 'ADJ',
      qty: s.kind === 'new' ? s.row.qty : r3(s.row.qty - s.stock!.onHand),
      balanceAfter: s.row.qty,
      reference,
      note: 'Opening stock',
      byId: ctx.membershipId,
    }));
  for (const part of chunks(moves)) await tx.insert(prodStockMoves).values(part);
  // The unit cost from the file (when given) becomes the item's cost; empty keeps what it had.
  await setUnitCosts(
    tx,
    ctx.companyId,
    steps.filter((s) => s.row.unitCost != null).map((s) => ({ id: s.kind === 'new' ? made.get(s.line)! : s.stock!.id, cost: s.row.unitCost! })),
  );
  return steps.map(({ line, kind, action }) => ({
    line,
    kind,
    action: action.replace(/^New/, 'Added').replace(/^Update/, 'Updated'),
  }));
}

/** Why an import can no longer be undone, or null. */
async function lockedBy(tx: Tx, companyId: string, reference: string) {
  const mine = await tx
    .select({ stockId: prodStockMoves.stockId, at: prodStockMoves.createdAt })
    .from(prodStockMoves)
    .where(and(eq(prodStockMoves.companyId, companyId), eq(prodStockMoves.reference, reference)));
  if (!mine.length) return { mine, why: 'Nothing left to undo' };
  const since = new Date(Math.min(...mine.map((m) => m.at.getTime())));
  const [later] = await tx
    .select({ name: prodStock.name, ref: prodStockMoves.reference })
    .from(prodStockMoves)
    .innerJoin(prodStock, eq(prodStock.id, prodStockMoves.stockId))
    .where(
      and(
        eq(prodStockMoves.companyId, companyId),
        inArray(prodStockMoves.stockId, [...new Set(mine.map((m) => m.stockId))]),
        sql`${prodStockMoves.createdAt} >= ${since.toISOString()}::timestamptz`,
        sql`coalesce(${prodStockMoves.reference}, '') <> ${reference}`,
      ),
    )
    .limit(1);
  return {
    mine,
    why: later ? `Stock has moved since (${later.name}: ${later.ref ?? 'a stock entry'}). Correct it with an adjustment instead.` : null,
  };
}

/** Takes an import back out of the production store: quantities reversed, items it created removed. */
export async function openingUndo(tx: Tx, ctx: ActionContext, reference: string) {
  if (!isImportReference(reference)) throw new Error('This is not an opening stock import');
  const { mine, why } = await lockedBy(tx, ctx.companyId, reference);
  if (!mine.length) return { items: 0 };
  if (why) throw new Error(why);
  const moves = await tx
    .select({ m: prodStockMoves, s: prodStock })
    .from(prodStockMoves)
    .innerJoin(prodStock, eq(prodStock.id, prodStockMoves.stockId))
    .where(and(eq(prodStockMoves.companyId, ctx.companyId), eq(prodStockMoves.reference, reference)))
    .for('update');
  const ids = moves.map(({ m }) => m.stockId);
  // Items with history from before the import keep it; the others were created by the import.
  const older = await tx
    .selectDistinct({ id: prodStockMoves.stockId })
    .from(prodStockMoves)
    .where(and(eq(prodStockMoves.companyId, ctx.companyId), inArray(prodStockMoves.stockId, ids), sql`coalesce(${prodStockMoves.reference}, '') <> ${reference}`));
  const keep = new Set(older.map((o) => o.id));
  await tx.delete(prodStockMoves).where(and(eq(prodStockMoves.companyId, ctx.companyId), eq(prodStockMoves.reference, reference)));
  const gone = moves.filter(({ m }) => m.type === 'IN' && !keep.has(m.stockId)).map(({ m }) => m.stockId);
  for (const part of chunks(gone)) await tx.delete(prodStock).where(and(eq(prodStock.companyId, ctx.companyId), inArray(prodStock.id, part)));
  const back = moves.filter(({ m }) => !gone.includes(m.stockId));
  for (const part of chunks(back)) {
    const values = sql.join(
      part.map(({ m }) => sql`(${m.stockId}::uuid, ${String(m.qty)}::numeric)`),
      sql`, `,
    );
    await tx.execute(sql`update prod_stock as s set on_hand = s.on_hand - v.q from (values ${values}) as v(id, q) where s.id = v.id and s.company_id = ${ctx.companyId}::uuid`);
  }
  return { items: moves.length };
}

/** References of opening imports made in Purchase (they carry production rows too, and are undone in Purchase). */
async function purchaseImports(tx: Tx, companyId: string, references: string[]): Promise<Set<string>> {
  if (!references.length || !(await portalOn(tx, companyId, PURCHASE))) return new Set();
  const rows = await tx
    .selectDistinct({ reference: procMoves.reference })
    .from(procMoves)
    .where(and(eq(procMoves.companyId, companyId), inArray(procMoves.reference, references)));
  return new Set(rows.flatMap((r) => (r.reference ? [r.reference] : [])));
}

/** Import opening stock into the production store (dryRun shows what it would do). */
export async function importOpeningStock(tx: Tx, ctx: ActionContext, input: { rows: unknown; dryRun: boolean }): Promise<StockImportResult> {
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  const parsed = importRowsInput.parse(input.rows).map((r) => ({ ...r, store: 'production' as const }));
  // The same item twice would clash in the store: say which rows, save nothing.
  const dups = duplicateProblems(parsed);
  if (dups.length) return { reference: null, added: 0, updated: 0, same: 0, toProduction: 0, value: 0, actions: [], problems: dups };
  const rows = parsed.map((r) => ({ line: r.line, name: r.name, unit: r.unit, qty: r.qty, location: r.location, unitCost: r.unitCost }));
  const reference = input.dryRun ? null : importReference(newImportBatch());
  const actions = reference ? await openingBook(tx, ctx, rows, reference) : await openingPreview(tx, ctx.companyId, rows);
  const sum = summarise(actions);
  if (reference)
    await audit(tx, {
      companyId: ctx.companyId,
      actorId: ctx.membershipId,
      action: 'production.stock.import',
      entity: 'prod_stock',
      data: {
        reference,
        summary: [`Production store opening stock: ${sum.added} added, ${sum.updated} updated (${reference})`],
      },
      requestId: ctx.requestId,
    });
  return {
    reference,
    ...sum,
    toProduction: 0,
    value: 0,
    actions,
    problems: [],
  };
}

/** Undo a production store import made here (an import made in Purchase is undone in Purchase). */
export async function undoOpeningStock(tx: Tx, ctx: ActionContext, input: { reference: string }) {
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  if ((await purchaseImports(tx, ctx.companyId, [input.reference])).size) throw new Error('This opening stock was uploaded in Purchase: undo it in Purchase → Stock → Import opening stock.');
  const done = await openingUndo(tx, ctx, input.reference);
  if (!done.items) throw new Error('Nothing left to undo');
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'production.stock.import.undo',
    entity: 'prod_stock',
    data: {
      reference: input.reference,
      summary: [`Production store: undid ${input.reference} (${done.items} items)`],
    },
    requestId: ctx.requestId,
  });
  return { ok: true as const, ...done };
}

/** The latest imports into the production store, for the Undo list. */
export async function openingBatches(tx: Tx, ctx: SessionContext): Promise<StockImportBatch[]> {
  const rows = await tx
    .select({
      reference: prodStockMoves.reference,
      at: sql<string>`min(${prodStockMoves.createdAt})`,
      by: sql<string | null>`min(${prodStockMoves.byId}::text)`,
      lines: sql<number>`count(*)::int`,
    })
    .from(prodStockMoves)
    .where(and(eq(prodStockMoves.companyId, ctx.companyId), like(prodStockMoves.reference, 'Opening stock %'), ne(prodStockMoves.type, 'OUT')))
    .groupBy(prodStockMoves.reference)
    .orderBy(desc(sql`min(${prodStockMoves.createdAt})`))
    .limit(5);
  const people = await peopleById(
    tx,
    rows.map((r) => r.by),
  );
  // Imports made in Purchase are listed (and undone) in Purchase.
  const fromPurchase = await purchaseImports(
    tx,
    ctx.companyId,
    rows.flatMap((r) => (r.reference ? [r.reference] : [])),
  );
  const out: StockImportBatch[] = [];
  for (const r of rows) {
    if (!isImportReference(r.reference) || fromPurchase.has(r.reference!)) continue;
    out.push({
      reference: r.reference!,
      at: new Date(r.at).toISOString(),
      by: r.by ? (people.get(r.by) ?? '') : '',
      lines: r.lines,
      locked: (await lockedBy(tx, ctx.companyId, r.reference!)).why,
    });
  }
  return out;
}
