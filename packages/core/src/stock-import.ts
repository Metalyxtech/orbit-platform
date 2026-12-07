// Opening stock import: reading a company's own Excel or CSV of stock into the Purchase store
// (main store) or the Production store. Pure, so the browser (preview) and the server (import)
// check rows the same way, and tests cover it.
//
// Where the stock goes depends on the company's portals:
//  - Purchase only: the Purchase (main) store.
//  - Production only: the Production store.
//  - Both: uploaded in Purchase (a "Store" column sends rows to the Production store), or by the
//    production store keeper straight into the Production store from Production.

export type StockTarget = 'purchase' | 'production';
export type StockStore = 'main' | 'production';

export type StockField = 'code' | 'name' | 'category' | 'unit' | 'qty' | 'unitCost' | 'reorderLevel' | 'location' | 'store';

export interface StockColumn {
  field: StockField;
  label: string;
  /** Required for this target. */
  required: boolean;
  help: string;
  example: string | number;
  /** Header words that mean this column (lower case, without punctuation). */
  aliases: string[];
}

/** The template columns for a store; Purchase with Production also gets "Store". */
export function stockColumns(target: StockTarget, withStore = false): StockColumn[] {
  const all: (StockColumn & { only?: StockTarget })[] = [
    {
      field: 'code',
      label: 'Item code',
      required: false,
      only: 'purchase',
      help: 'Your code for the item. Left empty: one is made for you (MAT-0001).',
      example: 'MS-PL-10',
      aliases: ['code', 'itemcode', 'materialcode', 'partno', 'partnumber', 'sku', 'itemno', 'skucode'],
    },
    {
      field: 'name',
      label: 'Item name',
      required: true,
      help: 'What the material is.',
      example: 'MS plate 10 mm',
      aliases: ['name', 'item', 'itemname', 'material', 'materialname', 'description', 'itemdescription', 'particulars'],
    },
    {
      field: 'category',
      label: 'Category',
      required: false,
      only: 'purchase',
      help: 'Group, e.g. Raw material, Consumables.',
      example: 'Raw material',
      aliases: ['category', 'group', 'type', 'materialgroup', 'itemgroup'],
    },
    {
      field: 'unit',
      label: 'Unit',
      required: true,
      help: 'kg, MT, nos, m, l, set…',
      example: 'kg',
      aliases: ['unit', 'uom', 'units', 'unitofmeasure', 'measure'],
    },
    {
      field: 'qty',
      label: 'Opening quantity',
      required: true,
      help: 'Quantity in stock today.',
      example: 1250,
      aliases: ['qty', 'quantity', 'openingqty', 'openingquantity', 'openingstock', 'stock', 'onhand', 'balance', 'closingstock', 'stockqty'],
    },
    {
      field: 'unitCost',
      label: 'Unit cost',
      required: false,
      help: 'Cost per unit, for stock value and project cost.',
      example: 68.5,
      aliases: ['unitcost', 'cost', 'rate', 'price', 'unitprice', 'avgcost', 'averagecost', 'unitrate'],
    },
    {
      field: 'reorderLevel',
      label: 'Reorder level',
      required: false,
      only: 'purchase',
      help: 'Warn when stock falls to this.',
      example: 200,
      aliases: ['reorderlevel', 'reorder', 'minstock', 'minimumstock', 'minqty', 'safetystock'],
    },
    {
      field: 'location',
      label: 'Location',
      required: false,
      help: 'Rack or bay.',
      example: 'Rack A2',
      aliases: ['location', 'rack', 'bin', 'bay', 'store location', 'storelocation', 'place'],
    },
    {
      field: 'store',
      label: 'Store',
      required: false,
      help: '"Main store" (empty) or "Production store" for material already on the shop floor.',
      example: 'Main store',
      aliases: ['store', 'storename', 'warehouse', 'godown'],
    },
  ];
  return all.filter((c) => (c.field === 'store' ? withStore : !c.only || c.only === target)).map(({ only: _o, ...c }) => c);
}

const squash = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** Which spreadsheet column (index) holds each field, guessed from the header row. */
export function guessMapping(headers: unknown[], columns: StockColumn[]): Partial<Record<StockField, number>> {
  const out: Partial<Record<StockField, number>> = {};
  const used = new Set<number>();
  const keys = headers.map(squash);
  // Exact matches first, then a header that contains the word (e.g. "Opening Qty (kg)").
  for (const pass of ['exact', 'contains'] as const) {
    for (const c of columns) {
      if (out[c.field] !== undefined) continue;
      const words = [squash(c.label), ...c.aliases.map(squash)];
      const i = keys.findIndex((k, idx) => !used.has(idx) && k && (pass === 'exact' ? words.includes(k) : words.some((w) => w.length > 2 && k.includes(w))));
      if (i >= 0) {
        out[c.field] = i;
        used.add(i);
      }
    }
  }
  return out;
}

const UNITS: [RegExp, string][] = [
  [/^(kg|kgs|kilo|kilos|kilogram|kilograms)$/, 'kg'],
  [/^(mt|t|ton|tons|tonne|tonnes|metricton|mts)$/, 'MT'],
  [/^(g|gm|gms|gram|grams)$/, 'g'],
  [/^(no|nos|number|numbers|pc|pcs|piece|pieces|ea|each|unit|units|qty)$/, 'nos'],
  [/^(m|mtr|mtrs|meter|meters|metre|metres|rmt|rm)$/, 'm'],
  [/^(mm)$/, 'mm'],
  [/^(ft|feet|foot|rft)$/, 'ft'],
  [/^(l|lt|ltr|ltrs|litre|litres|liter|liters)$/, 'l'],
  [/^(ml)$/, 'ml'],
  [/^(set|sets)$/, 'set'],
  [/^(pair|pairs|pr)$/, 'pair'],
  [/^(box|boxes)$/, 'box'],
  [/^(roll|rolls)$/, 'roll'],
  [/^(bag|bags)$/, 'bag'],
  [/^(drum|drums)$/, 'drum'],
  [/^(sheet|sheets)$/, 'sheet'],
  [/^(sqm|sqmtr|m2|sqmeter|sqmetre|squaremeter|squaremetre)$/, 'sqm'],
  [/^(sqft|ft2|squarefeet)$/, 'sqft'],
  [/^(cum|m3|cubicmeter|cubicmetre)$/, 'cum'],
  [/^(lot|lots)$/, 'lot'],
];

/** One spelling per unit: "Kgs", "KG" and "kilogram" all become "kg". Unknown units are kept as typed. */
export function normaliseUnit(raw: unknown): string {
  const s = String(raw ?? '').trim();
  const k = squash(s);
  for (const [re, unit] of UNITS) if (re.test(k)) return unit;
  return s.slice(0, 20);
}

/** A number from a cell: 1250, "1,250.50", "1250,5", "₹ 68.5", "12 kg". Null when there is none. */
export function parseNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let s = String(raw ?? '')
    .replace(/[₹$£€\s]/g, '')
    .replace(/[a-z]+$/i, '');
  // "1250,5" (decimal comma) vs "1,250" (thousands): grouping always has three digits after the comma.
  s = /^-?\d+,\d{1,2}$|^-?\d+,\d{4,}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const storeOf = (raw: unknown): StockStore | null => {
  const k = squash(raw);
  if (!k || ['main', 'mainstore', 'stores', 'store', 'purchase', 'purchasestore', 'central', 'centralstore', 'godown', 'warehouse'].includes(k)) return 'main';
  if (['production', 'productionstore', 'prod', 'shopfloor', 'workshop', 'floor', 'site'].includes(k)) return 'production';
  return null;
};

export interface StockImportRow {
  /** Spreadsheet row number (the header is row 1), for messages. */
  line: number;
  code: string | null;
  name: string;
  category: string | null;
  unit: string;
  qty: number;
  unitCost: number | null;
  reorderLevel: number | null;
  location: string | null;
  store: StockStore;
}

export interface StockImportProblem {
  line: number;
  messages: string[];
}

export const MAX_IMPORT_ROWS = 5000;

/**
 * Turns spreadsheet rows (header first) into stock rows with their problems: missing name or unit,
 * a quantity that is not a number, the same item twice. Empty rows are skipped.
 */
export function readStockRows(sheet: unknown[][], mapping: Partial<Record<StockField, number>>, target: StockTarget, withStore = false) {
  const rows: StockImportRow[] = [];
  const problems: StockImportProblem[] = [];
  const cell = (r: unknown[], f: StockField) => (mapping[f] === undefined ? undefined : r[mapping[f]!]);
  const text = (r: unknown[], f: StockField, max: number) => {
    const v = cell(r, f);
    const s = v === undefined || v === null ? '' : String(v).trim();
    return s ? s.slice(0, max) : null;
  };
  const body = sheet.slice(1);
  if (body.length > MAX_IMPORT_ROWS)
    problems.push({
      line: 1,
      messages: [`The file has ${body.length} rows; import up to ${MAX_IMPORT_ROWS} at a time.`],
    });
  body.slice(0, MAX_IMPORT_ROWS).forEach((r, i) => {
    const line = i + 2;
    if (!r || r.every((v) => v === null || v === undefined || String(v).trim() === '')) return;
    const msgs: string[] = [];
    const name = text(r, 'name', 200);
    const unitRaw = text(r, 'unit', 30);
    const qty = parseNumber(cell(r, 'qty'));
    const unitCost = parseNumber(cell(r, 'unitCost'));
    const reorder = parseNumber(cell(r, 'reorderLevel'));
    const code = target === 'purchase' ? (text(r, 'code', 40)?.toUpperCase() ?? null) : null;
    const store = withStore ? storeOf(cell(r, 'store')) : 'main';
    if (!name) msgs.push('Item name is empty');
    if (!unitRaw) msgs.push('Unit is empty');
    if (qty === null) msgs.push('Opening quantity is not a number');
    else if (qty < 0) msgs.push('Opening quantity cannot be negative');
    if (cell(r, 'unitCost') !== undefined && String(cell(r, 'unitCost') ?? '').trim() !== '' && (unitCost === null || unitCost < 0)) msgs.push('Unit cost is not a valid amount');
    if (store === null) msgs.push('Store must be "Main store" or "Production store"');
    const unit = normaliseUnit(unitRaw);
    if (msgs.length) problems.push({ line, messages: msgs });
    else
      rows.push({
        line,
        code,
        name: name!,
        category: target === 'purchase' ? text(r, 'category', 60) : null,
        unit,
        qty: Math.round(qty! * 1000) / 1000,
        unitCost: unitCost === null ? null : Math.round(unitCost * 100) / 100,
        reorderLevel: reorder === null ? null : Math.max(0, reorder),
        location: text(r, 'location', 60),
        store: store ?? 'main',
      });
  });
  // The same item twice is never booked: the second row would overwrite the first (or clash in the store).
  const dups = duplicateProblems(rows);
  if (dups.length) {
    const bad = new Set(dups.map((d) => d.line));
    problems.push(...dups);
    problems.sort((a, b) => a.line - b.line);
    return { rows: rows.filter((r) => !bad.has(r.line)), problems };
  }
  return { rows, problems };
}

/** A store's key for an item: its name and unit, spelled any way ("Welding Rod", "welding rod "). */
export const itemKey = (name: string, unit: string) => `${name.trim().replace(/\s+/g, ' ').toLowerCase()}|${normaliseUnit(unit).toLowerCase()}`;

/**
 * Rows that repeat an earlier row: the same item code, or the same name and unit in the same store
 * (even with different codes, or written in other capitals). The first row is kept.
 */
export function duplicateProblems(rows: Pick<StockImportRow, 'line' | 'code' | 'name' | 'unit' | 'store'>[]): StockImportProblem[] {
  const byCode = new Map<string, number>();
  const byName = new Map<string, number>();
  const out: StockImportProblem[] = [];
  for (const r of rows) {
    const msgs: string[] = [];
    const code = r.code?.trim().toUpperCase();
    const name = `${r.store}|${itemKey(r.name, r.unit)}`;
    const sameCode = code ? byCode.get(code) : undefined;
    const sameName = byName.get(name);
    if (sameCode) msgs.push(`Item code ${code} is already on row ${sameCode}`);
    else if (sameName) msgs.push(`Same item as row ${sameName} (${r.name.trim()}, ${normaliseUnit(r.unit)}${r.store === 'production' ? ', production store' : ''}). Keep one row and add the quantities`);
    if (msgs.length) out.push({ line: r.line, messages: msgs });
    else {
      if (code) byCode.set(code, r.line);
      byName.set(name, r.line);
    }
  }
  return out;
}

/** What an import did (or would do), shown before anything is saved and after. */
export interface StockImportResult {
  reference: string | null;
  added: number;
  updated: number;
  same: number;
  /** Rows booked into the production store (Purchase import with both stores). */
  toProduction: number;
  /** Purchase store: the stock value of the rows (qty × unit cost). */
  value: number;
  /** Per row: what happens to it ("New", "Update: 40 → 55 kg"). */
  actions: { line: number; action: string; kind: 'new' | 'update' | 'same' }[];
  /** Rows the server would not take, with why (e.g. unit differs from the item already in stock). */
  problems: StockImportProblem[];
}

/** An earlier import, for the "Undo" list. */
export interface StockImportBatch {
  reference: string;
  at: string;
  by: string;
  lines: number;
  /** Why it can no longer be undone (stock has moved since), or null. */
  locked: string | null;
}

/** The reference written on every ledger line of one import, so it can be found and undone. */
export const importReference = (batch: string) => `Opening stock ${batch}`;
export const isImportReference = (ref: string | null | undefined) => !!ref && /^Opening stock [A-Z0-9-]{6,}$/.test(ref);

/** A new import batch id: date and a short random part, e.g. "20261201-7K2Q". */
export function newImportBatch(now = new Date()) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rnd = Array.from({ length: 4 }, () => abc[Math.floor(Math.random() * abc.length)]).join('');
  return `${now.toISOString().slice(0, 10).replace(/-/g, '')}-${rnd}`;
}

/** Summary of an import: what was (or would be) added and updated. */
export function summarise(actions: { kind: 'new' | 'update' | 'same' }[]) {
  return {
    added: actions.filter((a) => a.kind === 'new').length,
    updated: actions.filter((a) => a.kind === 'update').length,
    same: actions.filter((a) => a.kind === 'same').length,
  };
}

/** Rows of a CSV file (commas or semicolons, quoted cells, Excel's "Save as CSV"). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
