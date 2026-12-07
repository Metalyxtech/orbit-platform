import { and, desc, eq, inArray, like, sql } from 'drizzle-orm';
import { audit, type ActionContext, type SessionContext } from '@orbit/core';
import { importRowsInput, portalOn, productionOpening, type OpeningAction, type StoreItem } from '@orbit/core/stock-bridge';
import { duplicateProblems, importReference, isImportReference, itemKey, newImportBatch, normaliseUnit, summarise, type StockImportBatch, type StockImportProblem, type StockImportResult } from '@orbit/core/stock-import';
import { procItems, procLines, procMoves, type Tx } from '@orbit/db';
import { r2, r3 } from '../engine';
import { myRole, peopleById, requireRole } from './shared';

// Opening stock for the Purchase (main) store: a new company loads its stock from Excel in one go.
// With Production too, this is the one place to upload: rows marked "Production store" are booked
// into the production store through @orbit/core/stock-bridge, in the same transaction.
// Items match on item code, else on name and unit. An item already in stock is set to the uploaded
// quantity (the difference is booked as an adjustment); a new one is booked IN, with a code made
// for it when the file has none. All or nothing: one bad row and nothing is saved. Every ledger
// line carries the import reference, so the import can be undone until stock moves.

const PRODUCTION = 'production';
const key = itemKey;
const chunks = <T>(list: T[], size = 300) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
const fmt = (v: number) => String(r3(v));

type Item = typeof procItems.$inferSelect;
type Row = ReturnType<typeof importRowsInput.parse>[number];

function plan(rows: Row[], items: Item[]) {
  const byCode = new Map(items.map((i) => [i.code.toUpperCase(), i]));
  const byName = new Map(items.filter((i) => i.active).map((i) => [key(i.name, i.unit), i]));
  let seq = Math.max(0, ...items.map((i) => Number(/^MAT-(\d+)$/.exec(i.code)?.[1] ?? 0)));
  const taken = new Set(byCode.keys());
  const problems: StockImportProblem[] = [];
  const steps: (OpeningAction & {
    row: Row;
    item: Item | undefined;
    code: string;
  })[] = [];
  for (const row of rows) {
    const item = row.code ? byCode.get(row.code.toUpperCase()) : byName.get(key(row.name, row.unit));
    if (item && normaliseUnit(item.unit).toLowerCase() !== normaliseUnit(row.unit).toLowerCase()) {
      problems.push({
        line: row.line,
        messages: [`${item.code} is kept in ${item.unit}; give the quantity in ${item.unit}`],
      });
      continue;
    }
    if (item && item.reserved > row.qty + 1e-9) {
      problems.push({
        line: row.line,
        messages: [`${fmt(item.reserved)} ${item.unit} of ${item.code} is reserved for requests; the quantity cannot be below that`],
      });
      continue;
    }
    if (!item) {
      let code = row.code?.toUpperCase();
      if (!code) {
        do code = `MAT-${String(++seq).padStart(4, '0')}`;
        while (taken.has(code));
      }
      taken.add(code);
      steps.push({
        line: row.line,
        kind: 'new',
        action: `New ${code}: ${fmt(row.qty)} ${row.unit}`,
        row,
        item,
        code,
      });
    } else if (Math.abs(item.onHand - row.qty) < 1e-9 && item.active)
      steps.push({
        line: row.line,
        kind: 'same',
        action: `No change: ${item.code} already ${fmt(row.qty)} ${item.unit}`,
        row,
        item,
        code: item.code,
      });
    else
      steps.push({
        line: row.line,
        kind: 'update',
        action: `Update ${item.code}: ${fmt(item.onHand)} → ${fmt(row.qty)} ${item.unit}`,
        row,
        item,
        code: item.code,
      });
  }
  return { steps, problems };
}

async function book(tx: Tx, ctx: ActionContext, steps: ReturnType<typeof plan>['steps'], reference: string) {
  const made = new Map<number, string>();
  const fresh = steps.filter((s) => s.kind === 'new');
  for (const part of chunks(fresh)) {
    const ids = await tx
      .insert(procItems)
      .values(
        part.map((s) => ({
          companyId: ctx.companyId,
          code: s.code,
          name: s.row.name,
          category: s.row.category || 'General',
          unit: s.row.unit,
          onHand: s.row.qty,
          reorderLevel: s.row.reorderLevel ?? 0,
          location: s.row.location,
          avgCost: s.row.unitCost ?? 0,
        })),
      )
      .returning({ id: procItems.id });
    part.forEach((s, i) => made.set(s.line, ids[i].id));
  }
  // Existing items: the quantity is set; cost, reorder level, location and category are filled in when the file gives them.
  for (const part of chunks(steps.filter((s) => s.kind !== 'new'))) {
    const values = sql.join(
      part.map(
        (s) =>
          sql`(${s.item!.id}::uuid, ${String(s.row.qty)}::numeric, ${s.row.unitCost === null ? null : String(s.row.unitCost)}::numeric, ${s.row.reorderLevel === null ? null : String(s.row.reorderLevel)}::numeric, ${s.row.location}::text, ${s.row.category}::text)`,
      ),
      sql`, `,
    );
    await tx.execute(
      sql`update proc_items as i set on_hand = v.q, avg_cost = coalesce(v.c, i.avg_cost), reorder_level = coalesce(v.r, i.reorder_level), location = coalesce(v.l, i.location), category = coalesce(v.g, i.category), active = true from (values ${values}) as v(id, q, c, r, l, g) where i.id = v.id and i.company_id = ${ctx.companyId}::uuid`,
    );
  }
  const moves = steps
    .filter((s) => s.kind !== 'same')
    .map((s) => ({
      companyId: ctx.companyId,
      itemId: s.kind === 'new' ? made.get(s.line)! : s.item!.id,
      type: (s.kind === 'new' ? 'IN' : 'ADJ') as 'IN' | 'ADJ',
      qty: s.kind === 'new' ? s.row.qty : r3(s.row.qty - s.item!.onHand),
      balanceAfter: s.row.qty,
      reference,
      note: 'Opening stock',
      byId: ctx.membershipId,
    }));
  for (const part of chunks(moves)) await tx.insert(procMoves).values(part);
}

/** Imports opening stock (dryRun: only says what it would do). */
export async function importOpeningStock(tx: Tx, ctx: ActionContext, input: { rows: unknown; dryRun: boolean }): Promise<StockImportResult> {
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  const rows = importRowsInput.parse(input.rows);
  const withProduction = await portalOn(tx, ctx.companyId, PRODUCTION);
  const main = rows.filter((r) => !withProduction || r.store === 'main');
  const floor = withProduction
    ? rows
        .filter((r) => r.store === 'production')
        .map((r) => ({
          line: r.line,
          name: r.name,
          unit: r.unit,
          qty: r.qty,
          location: r.location,
          unitCost: r.unitCost,
        }))
    : [];

  const q = tx.select().from(procItems).where(eq(procItems.companyId, ctx.companyId));
  const items = input.dryRun ? await q : await q.for('update');
  const planned = plan(main, items);
  const steps = planned.steps;
  // Checked again here (the screen checks too): the same code, or the same item twice in one store.
  const problems = [...duplicateProblems(rows.map((r) => ({ ...r, store: withProduction ? r.store : ('main' as const) }))), ...planned.problems].sort((a, b) => a.line - b.line);
  const value = r2(steps.reduce((s, st) => s + st.row.qty * (st.row.unitCost ?? st.item?.avgCost ?? 0), 0));
  const dry = input.dryRun || problems.length > 0;
  const reference = dry ? null : importReference(newImportBatch());
  if (reference) await book(tx, ctx, steps, reference);
  const floorActions = floor.length ? await (reference ? productionOpening().book(tx, ctx, floor, reference) : productionOpening().preview(tx, ctx.companyId, floor)) : [];
  const actions = [
    ...steps.map(({ line, kind, action }) => ({
      line,
      kind,
      action: reference ? action.replace(/^New/, 'Added').replace(/^Update/, 'Updated') : action,
    })),
    ...floorActions.map((a) => ({
      ...a,
      action: `Production store: ${a.action}`,
    })),
  ].sort((a, b) => a.line - b.line);
  const sum = summarise(actions);
  if (reference)
    await audit(tx, {
      companyId: ctx.companyId,
      actorId: ctx.membershipId,
      action: 'procurement.stock.import',
      entity: 'proc_items',
      data: {
        reference,
        summary: [`Opening stock: ${sum.added} added, ${sum.updated} updated${floor.length ? `, ${floor.length} to the production store` : ''} (${reference})`],
      },
      requestId: ctx.requestId,
    });
  return {
    reference,
    ...sum,
    toProduction: floor.length,
    value,
    actions,
    problems,
  };
}

/** Why an import can no longer be undone in the main store, or null. */
async function lockedBy(tx: Tx, companyId: string, reference: string) {
  const mine = await tx
    .select({
      itemId: procMoves.itemId,
      type: procMoves.type,
      at: procMoves.createdAt,
    })
    .from(procMoves)
    .where(and(eq(procMoves.companyId, companyId), eq(procMoves.reference, reference)));
  if (!mine.length) return { mine, why: null };
  const ids = [...new Set(mine.map((m) => m.itemId))];
  const since = new Date(Math.min(...mine.map((m) => m.at.getTime())));
  const [later] = await tx
    .select({ code: procItems.code, ref: procMoves.reference })
    .from(procMoves)
    .innerJoin(procItems, eq(procItems.id, procMoves.itemId))
    .where(
      and(
        eq(procMoves.companyId, companyId),
        inArray(procMoves.itemId, ids),
        sql`${procMoves.createdAt} >= ${since.toISOString()}::timestamptz`,
        sql`coalesce(${procMoves.reference}, '') <> ${reference}`,
      ),
    )
    .limit(1);
  if (later)
    return {
      mine,
      why: `Stock has moved since (${later.code}: ${later.ref ?? 'a stock entry'}). Correct it with a stock entry instead.`,
    };
  const created = mine.filter((m) => m.type === 'IN').map((m) => m.itemId);
  const [used] = created.length
    ? await tx
        .select({ code: procItems.code })
        .from(procLines)
        .innerJoin(procItems, eq(procItems.id, procLines.itemId))
        .where(and(eq(procLines.companyId, companyId), inArray(procLines.itemId, created)))
        .limit(1)
    : [];
  return {
    mine,
    why: used ? `${used.code} is already on a purchase request. Correct it with a stock entry instead.` : null,
  };
}

/** Undoes an import in both stores: quantities reversed, items it created removed. */
export async function undoOpeningStock(tx: Tx, ctx: ActionContext, input: { reference: string }) {
  requireRole(await myRole(tx, ctx), 'store', 'manager');
  if (!isImportReference(input.reference)) throw new Error('This is not an opening stock import');
  const { mine, why } = await lockedBy(tx, ctx.companyId, input.reference);
  if (why) throw new Error(why);
  if (mine.length) {
    await tx
      .select({ id: procItems.id })
      .from(procItems)
      .where(and(eq(procItems.companyId, ctx.companyId), inArray(procItems.id, [...new Set(mine.map((m) => m.itemId))])))
      .for('update');
    const moves = await tx
      .select()
      .from(procMoves)
      .where(and(eq(procMoves.companyId, ctx.companyId), eq(procMoves.reference, input.reference)));
    const older = await tx
      .selectDistinct({ id: procMoves.itemId })
      .from(procMoves)
      .where(
        and(
          eq(procMoves.companyId, ctx.companyId),
          inArray(
            procMoves.itemId,
            moves.map((m) => m.itemId),
          ),
          sql`coalesce(${procMoves.reference}, '') <> ${input.reference}`,
        ),
      );
    const keep = new Set(older.map((o) => o.id));
    await tx.delete(procMoves).where(and(eq(procMoves.companyId, ctx.companyId), eq(procMoves.reference, input.reference)));
    const gone = moves.filter((m) => m.type === 'IN' && !keep.has(m.itemId)).map((m) => m.itemId);
    for (const part of chunks(gone)) await tx.delete(procItems).where(and(eq(procItems.companyId, ctx.companyId), inArray(procItems.id, part)));
    for (const part of chunks(moves.filter((m) => !gone.includes(m.itemId)))) {
      const values = sql.join(
        part.map((m) => sql`(${m.itemId}::uuid, ${String(m.qty)}::numeric)`),
        sql`, `,
      );
      await tx.execute(sql`update proc_items as i set on_hand = i.on_hand - v.q from (values ${values}) as v(id, q) where i.id = v.id and i.company_id = ${ctx.companyId}::uuid`);
    }
  }
  const floor = (await portalOn(tx, ctx.companyId, PRODUCTION)) ? await productionOpening().undo(tx, ctx, input.reference) : { items: 0 };
  const items = mine.length + floor.items;
  if (!items) throw new Error('Nothing left to undo');
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'procurement.stock.import.undo',
    entity: 'proc_items',
    data: {
      reference: input.reference,
      summary: [`Opening stock: undid ${input.reference} (${items} items)`],
    },
    requestId: ctx.requestId,
  });
  return { ok: true as const, items };
}

/** The latest imports (both stores), for the Undo list. */
export async function openingBatches(tx: Tx, ctx: SessionContext): Promise<StockImportBatch[]> {
  const rows = await tx
    .select({
      reference: procMoves.reference,
      at: sql<string>`min(${procMoves.createdAt})`,
      by: sql<string | null>`min(${procMoves.byId}::text)`,
      lines: sql<number>`count(*)::int`,
    })
    .from(procMoves)
    .where(and(eq(procMoves.companyId, ctx.companyId), like(procMoves.reference, 'Opening stock %')))
    .groupBy(procMoves.reference)
    .orderBy(desc(sql`min(${procMoves.createdAt})`))
    .limit(5);
  const people = await peopleById(
    tx,
    rows.map((r) => r.by),
  );
  const map = new Map<string, StockImportBatch>();
  for (const r of rows) {
    if (!isImportReference(r.reference)) continue;
    map.set(r.reference!, {
      reference: r.reference!,
      at: new Date(r.at).toISOString(),
      by: r.by ? (people.get(r.by)?.name ?? '') : '',
      lines: r.lines,
      locked: (await lockedBy(tx, ctx.companyId, r.reference!)).why,
    });
  }
  if (await portalOn(tx, ctx.companyId, PRODUCTION)) {
    for (const b of await productionOpening().batches(tx, ctx)) {
      const have = map.get(b.reference);
      map.set(
        b.reference,
        have
          ? {
              ...have,
              lines: have.lines + b.lines,
              locked: have.locked ?? b.locked,
            }
          : b,
      );
    }
  }
  return [...map.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
}

/** Main store items for production's material lists: name, unit and what is free to issue. */
export async function storeItems(tx: Tx, companyId: string): Promise<StoreItem[]> {
  const rows = await tx
    .select({
      name: procItems.name,
      unit: procItems.unit,
      onHand: procItems.onHand,
      reserved: procItems.reserved,
    })
    .from(procItems)
    .where(and(eq(procItems.companyId, companyId), eq(procItems.active, true)))
    .orderBy(procItems.name)
    .limit(3000);
  return rows.map((r) => ({
    name: r.name,
    unit: r.unit,
    available: r3(r.onHand - r.reserved),
    store: 'main' as const,
  }));
}
