import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { companyPortals, type Tx } from '@orbit/db';
import type { ActionContext, SessionContext } from './session';
import { MAX_IMPORT_ROWS, type StockImportBatch, type StockImportRow } from './stock-import';

// Opening stock across stores. When a company has both Purchase and Production, opening stock is
// uploaded once in Purchase; rows marked "Production store" are booked into the production store
// through this contract. Production registers how it books and undoes them; the app connects the
// two (quality-bridge.ts). No portal imports another.

/** True when the company has this portal switched on. */
export async function portalOn(tx: Tx, companyId: string, portal: string) {
  const [r] = await tx
    .select({ enabled: companyPortals.enabled })
    .from(companyPortals)
    .where(and(eq(companyPortals.companyId, companyId), eq(companyPortals.portal, portal)));
  return r?.enabled === true;
}

/** Rows as sent by the import screen; checked again on the server. */
export const importRowsInput = z
  .array(
    z.object({
      line: z.number().int().min(2),
      code: z.string().trim().max(40).nullable(),
      name: z.string().trim().min(1).max(200),
      category: z.string().trim().max(60).nullable(),
      unit: z.string().trim().min(1).max(30),
      qty: z.number().min(0).max(1e10),
      unitCost: z.number().min(0).max(1e10).nullable(),
      reorderLevel: z.number().min(0).max(1e10).nullable(),
      location: z.string().trim().max(60).nullable(),
      store: z.enum(['main', 'production']),
    }),
  )
  .min(1, 'The file has no stock rows')
  .max(MAX_IMPORT_ROWS, `Import up to ${MAX_IMPORT_ROWS} rows at a time`);

export type OpeningLine = Pick<StockImportRow, 'line' | 'name' | 'unit' | 'qty' | 'location'>;
/** Per row: what the import does there ("New", "Update: 40 → 55 kg"). */
export type OpeningAction = {
  line: number;
  action: string;
  kind: 'new' | 'update' | 'same';
};

export interface OpeningStockHandler {
  /** What booking these rows would do (no change). */
  preview(tx: Tx, companyId: string, rows: OpeningLine[]): Promise<OpeningAction[]>;
  /** Books the rows under one reference. */
  book(tx: Tx, ctx: ActionContext, rows: OpeningLine[], reference: string): Promise<OpeningAction[]>;
  /** Takes the rows of an import back out (none: 0 items). Throws when stock has moved since. */
  undo(tx: Tx, ctx: ActionContext, reference: string): Promise<{ items: number }>;
  /** The latest imports that reached this store. */
  batches(tx: Tx, ctx: SessionContext): Promise<StockImportBatch[]>;
}

const KEY = Symbol.for('orbit.opening-stock.registry');
const reg = ((globalThis as Record<symbol, unknown>)[KEY] ??= {}) as {
  production?: OpeningStockHandler;
};

/** Production registers how it takes opening stock sent from the Purchase import. */
export function serveProductionOpening(h: OpeningStockHandler) {
  reg.production = h;
}

/** The production store's handler, for the Purchase import. */
export function productionOpening(): OpeningStockHandler {
  if (!reg.production) throw new Error('SteelConnect360 cannot reach the production store right now. Try again in a moment.');
  return reg.production;
}

/** An item in a store, offered when production lists the material a work order needs. */
export interface StoreItem {
  name: string;
  unit: string;
  available: number;
  store: 'main' | 'production';
  location?: string | null;
}

type MainItems = (tx: Tx, companyId: string) => Promise<StoreItem[]>;
const items = ((globalThis as Record<symbol, unknown>)[Symbol.for('orbit.store-items.registry')] ??= {}) as { main?: MainItems; production?: MainItems };

/** Purchase registers how production can see what is in the main store. */
export function serveMainStoreItems(fn: MainItems) {
  items.main = fn;
}

/** What is in the main store (empty when the company has no Purchase portal). */
export async function mainStoreItems(tx: Tx, companyId: string): Promise<StoreItem[]> {
  if (!items.main || !(await portalOn(tx, companyId, 'procurement'))) return [];
  try {
    return await items.main(tx, companyId);
  } catch {
    return [];
  }
}

/** Production registers how Purchase can show what is in the production store. */
export function serveProductionStoreItems(fn: MainItems) {
  items.production = fn;
}

/** What is in the production store (empty when the company has no Production portal). */
export async function productionStoreItems(tx: Tx, companyId: string): Promise<StoreItem[]> {
  if (!items.production || !(await portalOn(tx, companyId, 'production'))) return [];
  try {
    return await items.production(tx, companyId);
  } catch {
    return [];
  }
}
