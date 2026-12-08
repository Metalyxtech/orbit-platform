'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type DragEvent } from 'react';
import {
  guessMapping,
  MAX_IMPORT_ROWS,
  parseCsv,
  readStockRows,
  stockColumns,
  type StockField,
  type StockImportBatch,
  type StockImportProblem,
  type StockImportResult,
  type StockImportRow,
  type StockTarget,
} from '@orbit/core/stock-import';
import { Button, ConfirmDialog } from './Controls';
import { Icon } from './Icon';
import { Chip } from './StatusChip';
import { useToast } from './Toast';

// Opening stock, shared by the Purchase store and the Production store. Three steps:
// 1. Add stock: drop an Excel or CSV file (the company's own sheet or our template), or type items in.
// 2. Match columns: guessed from the header row, folded away once everything needed is found.
// 3. Review: every row is editable in place, shows where it goes (main or production store, rack)
//    and what will happen to it; duplicates and mistakes are marked before anything is saved.
// Then import, all or nothing. The latest imports can be undone until stock moves.

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
type Sheet = unknown[][];
type Kind = 'new' | 'update' | 'same' | 'fix';
type Status = { kind: Kind; text: string };

/** One row being prepared: text as typed (checked by the same rules as the server). */
type Draft = { id: number; from: number | null } & Record<Exclude<StockField, 'store'>, string> & { store: 'main' | 'production' };
const FIELDS: StockField[] = ['code', 'name', 'category', 'unit', 'qty', 'unitCost', 'reorderLevel', 'location', 'store'];
const IDENTITY = Object.fromEntries(FIELDS.map((f, i) => [f, i])) as Record<StockField, number>;

const PAGE = 50;
const STATUS_CHIP = { new: ['ok', 'New'], update: ['steel', 'Update'], same: ['grey', 'No change'], fix: ['bad', 'Fix'] } as const;
const STORE_LABEL = { main: 'Main store', production: 'Production store' } as const;

let nextId = 1;
const blank = (store: Draft['store']): Draft => ({ id: nextId++, from: null, code: '', name: '', category: '', unit: '', qty: '', unitCost: '', reorderLevel: '', location: '', store });

async function readFile(file: File): Promise<Sheet> {
  if (/\.csv$/i.test(file.name) || file.type === 'text/csv') return parseCsv(await file.text());
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Upload an Excel file (.xlsx) or a CSV file. Old .xls files: open in Excel and save as .xlsx.');
  const { default: readAll } = await import('read-excel-file/browser');
  // A workbook with several sheets (e.g. our client setup file): the "Opening stock" sheet, else the first.
  const sheets = await readAll(file);
  return ((sheets.find((x) => /opening\s*stock/i.test(x.sheet)) ?? sheets[0])?.data ?? []) as Sheet;
}

const fmt = (v: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(v);
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

export function StockImport({
  target,
  withStore = false,
  currency,
  stockHref,
  productionHref,
  batches,
  run,
  undo,
}: {
  target: StockTarget;
  /** Purchase with Production: rows can go to the production store. */
  withStore?: boolean;
  /** Currency symbol shown before amounts. */
  currency?: string;
  stockHref: string;
  /** With both stores: the production store's stock list, linked after an import that reached it. */
  productionHref?: string;
  batches: StockImportBatch[];
  run: (input: { rows: StockImportRow[]; dryRun: boolean }) => Promise<Result<StockImportResult>>;
  undo: (input: { reference: string }) => Promise<Result<{ ok: true; items: number }>>;
}) {
  const router = useRouter();
  const toast = useToast();
  const columns = useMemo(() => stockColumns(target, withStore), [target, withStore]);
  const purchase = target === 'purchase';
  const home: Draft['store'] = purchase ? 'main' : 'production';
  const fileBox = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<Partial<Record<StockField, number>>>({});
  const [mapOpen, setMapOpen] = useState(false);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [check, setCheck] = useState<StockImportResult | null>(null);
  const [done, setDone] = useState<StockImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [undoing, setUndoing] = useState<StockImportBatch | null>(null);
  const [filter, setFilter] = useState<'all' | 'fix' | 'main' | 'production' | 'new' | 'update'>('all');
  const [page, setPage] = useState(0);

  const headers = sheet?.[0]?.map((h, i) => str(h) || `Column ${i + 1}`) ?? [];
  const missing = columns.filter((c) => c.required && mapping[c.field] === undefined);
  const money = (v: number) => (currency ? `${currency}${new Intl.NumberFormat(currency === '₹' ? 'en-IN' : 'en-US', { maximumFractionDigits: 2 }).format(v)}` : fmt(v));

  // The rows as the server will see them, with their problems (same rules as the server).
  const read = useMemo(() => {
    if (!drafts) return null;
    const grid: Sheet = [FIELDS, ...drafts.map((d) => FIELDS.map((f) => (f === 'store' ? STORE_LABEL[d.store] : d[f])))];
    return readStockRows(grid, IDENTITY, target, withStore);
  }, [drafts, target, withStore]);
  const problems: StockImportProblem[] = [...(read?.problems ?? []), ...(check?.problems ?? [])];
  const status = new Map<number, Status>();
  for (const a of check?.actions ?? []) status.set(a.line, { kind: a.kind, text: a.action });
  // Messages count rows from the header ("row 3"); the table numbers items from 1.
  const renumber = (m: string) => m.replace(/\brow (\d+)/g, (_, n) => `row ${Number(n) - 1}`);
  for (const p of problems) status.set(p.line, { kind: 'fix', text: [status.get(p.line)?.kind === 'fix' ? status.get(p.line)!.text : '', ...p.messages.map(renumber)].filter(Boolean).join('. ') });
  const filled = (d: Draft) => FIELDS.some((f) => f !== 'store' && d[f] !== '');
  const rowsOf = (drafts ?? []).map((d, i) => ({ d, line: i + 2 })).filter(({ d }) => filled(d));
  const count = {
    all: rowsOf.length,
    fix: rowsOf.filter((r) => status.get(r.line)?.kind === 'fix').length + (problems.some((p) => p.line === 1) ? 1 : 0),
    main: rowsOf.filter((r) => r.d.store === 'main').length,
    production: rowsOf.filter((r) => r.d.store === 'production').length,
    new: check?.added ?? 0,
    update: check?.updated ?? 0,
  };
  const shown = (drafts ?? [])
    .map((d, i) => ({ d, line: i + 2 }))
    .filter(({ d, line }) => {
      if (filter === 'all') return true;
      if (!filled(d)) return false;
      if (filter === 'main' || filter === 'production') return d.store === filter;
      return status.get(line)?.kind === filter;
    });
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const view = shown.slice(Math.min(page, pages - 1) * PAGE, Math.min(page, pages - 1) * PAGE + PAGE);
  const ready = !!check && !problems.length && !!read?.rows.length;

  function reset() {
    setFile(null);
    setSheet(null);
    setDrafts(null);
    setCheck(null);
    setDone(null);
    setFilter('all');
    setPage(0);
  }

  /** Turns the file into editable rows with the chosen columns. */
  function applyColumns(data: Sheet, m: Partial<Record<StockField, number>>) {
    const cell = (r: unknown[], f: StockField) => (m[f] === undefined ? '' : str(r[m[f]!]));
    const rows = data.slice(1, MAX_IMPORT_ROWS + 1).map((r, i): Draft => {
      const s = cell(r, 'store').toLowerCase().replace(/[^a-z]/g, '');
      const store: Draft['store'] = withStore ? (['production', 'productionstore', 'prod', 'shopfloor', 'workshop', 'floor', 'site'].includes(s) ? 'production' : 'main') : home;
      return { id: nextId++, from: i + 2, code: cell(r, 'code'), name: cell(r, 'name'), category: cell(r, 'category'), unit: cell(r, 'unit'), qty: cell(r, 'qty'), unitCost: cell(r, 'unitCost'), reorderLevel: cell(r, 'reorderLevel'), location: cell(r, 'location'), store };
    });
    setDrafts(rows);
    setCheck(null);
    setMapOpen(false);
    setPage(0);
    if (data.length - 1 > MAX_IMPORT_ROWS) toast(`Only the first ${fmt(MAX_IMPORT_ROWS)} rows are taken. Import the rest in a second file.`, 'bad');
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    reset();
    try {
      const data = (await readFile(f)).filter((r, i) => i === 0 || r.some((v) => str(v) !== ''));
      if (data.length < 2) throw new Error('The file has no rows under the header row.');
      const m = guessMapping(data[0], columns);
      setFile(f.name);
      setSheet(data);
      setMapping(m);
      // Everything needed was found: straight to the rows; otherwise ask for the missing columns.
      if (columns.every((c) => !c.required || m[c.field] !== undefined)) applyColumns(data, m);
      else setMapOpen(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'This file could not be read', 'bad');
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDrag(false);
    onFile(e.dataTransfer.files?.[0]);
  }

  function typeIn() {
    reset();
    setDrafts(Array.from({ length: 5 }, () => blank(home)));
  }

  function edit(id: number, patch: Partial<Draft>) {
    setDrafts((ds) => ds?.map((d) => (d.id === id ? { ...d, ...patch } : d)) ?? null);
    setCheck(null);
  }
  function remove(id: number) {
    setDrafts((ds) => ds?.filter((d) => d.id !== id) ?? null);
    setCheck(null);
  }
  function addRow() {
    setDrafts((ds) => [...(ds ?? []), blank(filter === 'production' ? 'production' : home)]);
    setFilter('all');
    setPage(Math.floor((drafts?.length ?? 0) / PAGE));
  }

  async function serverCheck(dryRun: boolean) {
    if (!read?.rows.length) return;
    setBusy(true);
    const res = await run({ rows: read.rows, dryRun });
    setBusy(false);
    setConfirm(false);
    if (!res.ok) return toast(res.error, 'bad');
    if (dryRun || res.data.problems.length) {
      setCheck(res.data);
      if (res.data.problems.length) {
        toast(`${res.data.problems.length} row${res.data.problems.length === 1 ? '' : 's'} to fix. Nothing was saved.`, 'bad');
        setFilter('fix');
        setPage(0);
      }
      return;
    }
    setDone(res.data);
    setDrafts(null);
    setSheet(null);
    setFile(null);
    toast(`Opening stock imported: ${res.data.added} added, ${res.data.updated} updated`);
    router.refresh();
  }

  async function onUndo() {
    if (!undoing) return;
    setBusy(true);
    const res = await undo({ reference: undoing.reference });
    setBusy(false);
    setUndoing(null);
    if (!res.ok) return toast(res.error, 'bad');
    toast(`Import undone (${res.data.items} items)`);
    setDone(null);
    router.refresh();
  }

  async function template() {
    const { default: write } = await import('write-excel-file/browser');
    const head = columns.map((c) => ({ value: `${c.label}${c.required ? ' *' : ''}`, fontWeight: 'bold' as const, backgroundColor: '#E8EEF5' }));
    const example = columns.map((c) => ({ value: c.example }));
    const example2 = columns.map((c) => ({
      value: ({ code: 'WR-315', name: 'Welding rod E6013 3.15 mm', category: 'Consumables', unit: 'box', qty: 40, unitCost: 1450, reorderLevel: 10, location: 'Rack C1', store: withStore ? 'Production store' : '' } as Record<StockField, string | number>)[c.field],
    }));
    const help = [
      [{ value: 'Column', fontWeight: 'bold' as const }, { value: 'Required', fontWeight: 'bold' as const }, { value: 'What to enter', fontWeight: 'bold' as const }],
      ...columns.map((c) => [{ value: c.label }, { value: c.required ? 'Yes' : 'No' }, { value: c.help }]),
      [],
      [{ value: 'Replace the two example rows with your stock. One row per item: the same item twice is refused, so add the quantities into one row.' }],
      [{ value: 'Up to 5,000 rows per file. Your own sheet works too: SteelConnect360 matches its column names when you upload it.' }],
    ];
    await write(
      [
        { data: [head, example, example2], sheet: 'Opening stock', columns: columns.map((c) => ({ width: c.field === 'name' ? 34 : c.field === 'store' ? 18 : 15 })), stickyRowsCount: 1 },
        { data: help, sheet: 'How to fill', columns: [{ width: 18 }, { width: 10 }, { width: 90 }] },
      ],
      {},
    ).toFile(`Opening stock template (${purchase ? 'Purchase' : 'Production'} store).xlsx`);
  }

  async function fixList() {
    if (!drafts) return;
    const { default: write } = await import('write-excel-file/browser');
    const bad = problems.filter((p) => p.line > 1);
    const data = [
      [...columns.map((c) => ({ value: c.label, fontWeight: 'bold' as const })), { value: 'To fix', fontWeight: 'bold' as const }],
      ...bad.map((p) => {
        const d = drafts[p.line - 2];
        return [...columns.map((c) => ({ value: c.field === 'store' ? STORE_LABEL[d.store] : d[c.field as Exclude<StockField, 'store'>] })), { value: p.messages.join('. '), color: '#B42318' }];
      }),
    ];
    await write(data, { sheet: 'To fix', stickyRowsCount: 1 }).toFile('Opening stock - rows to fix.xlsx');
  }

  const step = done ? 3 : drafts ? 3 : sheet ? 2 : 1;

  return (
    <div className="o-stack">
      {done && (
        <div className="o-imp-done" role="status">
          <span className="o-imp-done-ico" aria-hidden>
            <Icon name="check" size={20} />
          </span>
          <div>
            <strong>Opening stock imported</strong>
            <p>
              {done.added} new item{done.added === 1 ? '' : 's'}, {done.updated} updated
              {done.toProduction ? `, ${done.toProduction} in the production store` : ''}
              {done.value ? ` · stock value ${money(done.value)}` : ''} · reference {done.reference}
            </p>
          </div>
          <div className="o-row" style={{ marginLeft: 'auto', flexWrap: 'wrap' }}>
            {productionHref && done.toProduction > 0 && (
              <a className="o-btn small" href={productionHref}>
                Production store stock ({done.toProduction})
              </a>
            )}
            <a className="o-btn primary small" href={stockHref}>
              {productionHref ? 'Main store stock' : 'Open the stock list'}
            </a>
          </div>
        </div>
      )}

      <ol className="o-imp-steps" aria-label="Steps">
        {['Add your stock', 'Match the columns', 'Review and import'].map((t, i) => (
          <li key={t} className={step > i + 1 || (i === 2 && ready) ? 'done' : step === i + 1 ? 'on' : ''}>
            <span className="n">{i + 1}</span>
            <strong>{t}</strong>
          </li>
        ))}
      </ol>

      {!drafts && !mapOpen && (
        <section
          className={`o-imp-zone${drag ? ' drag' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
        >
          <span className="o-imp-zone-ico" aria-hidden>
            <Icon name="download" size={26} />
          </span>
          <h2>Drop your stock file here</h2>
          <p>
            Excel (.xlsx) or CSV, one row per item. Your own sheet works: we match its columns.{' '}
            {purchase
              ? withStore
                ? 'Main store and production store in one file: use the Store column for material already on the shop floor.'
                : 'Items, quantities and costs of your main store.'
              : 'What is in your shop-floor store today.'}
          </p>
          <div className="o-row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
            <Button variant="primary" onClick={() => fileBox.current?.click()}>
              Choose file
            </Button>
            <Button onClick={template}>Download template</Button>
            <Button onClick={typeIn}>Type items in instead</Button>
          </div>
          <input ref={fileBox} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          <ul className="o-imp-rules">
            <li>An item already in stock is set to the quantity you give (no double counting)</li>
            <li>The same item twice is refused: one row per item</li>
            <li>All or nothing, and the import can be undone</li>
          </ul>
        </section>
      )}

      {sheet && (mapOpen || !drafts) && (
        <section className="o-panel">
          <div className="o-panel-head">
            <h2>Match the columns of {file}</h2>
            <span className="faint" style={{ fontSize: 12 }}>
              {fmt(sheet.length - 1)} rows · * required
            </span>
          </div>
          <div className="o-imp-map">
            {columns.map((c) => (
              <label key={c.field} className="o-field">
                {c.label}
                {c.required ? ' *' : ''}
                <select className="o-input" value={mapping[c.field] ?? ''} onChange={(e) => setMapping((m) => ({ ...m, [c.field]: e.target.value === '' ? undefined : Number(e.target.value) }))} aria-invalid={c.required && mapping[c.field] === undefined}>
                  <option value="">{c.required ? 'Choose a column' : 'Not in my file'}</option>
                  {headers.map((h, i) => (
                    <option key={i} value={i}>
                      {h}
                    </option>
                  ))}
                </select>
                <span className="help">{c.help}</span>
              </label>
            ))}
          </div>
          <div className="o-row" style={{ marginTop: 14, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            {missing.length > 0 && <span className="o-chip bad">Choose: {missing.map((c) => c.label).join(', ')}</span>}
            <Button onClick={reset}>Choose another file</Button>
            <Button variant="primary" disabled={missing.length > 0} onClick={() => applyColumns(sheet, mapping)}>
              Use these columns
            </Button>
          </div>
        </section>
      )}

      {drafts && read && (
        <section className="o-panel flush">
          <div className="o-imp-bar">
            <div>
              <strong>{file ?? 'Items typed in'}</strong>
              {file && sheet && (
                <span className="faint">
                  {' '}
                  · columns:{' '}
                  {columns
                    .filter((c) => mapping[c.field] !== undefined)
                    .map((c) => `${c.label} ← ${headers[mapping[c.field]!]}`)
                    .join(', ')}
                </span>
              )}
            </div>
            <div className="o-row" style={{ flexWrap: 'wrap' }}>
              {file && sheet && (
                <Button size="small" onClick={() => setMapOpen(true)}>
                  Change columns
                </Button>
              )}
              <Button size="small" onClick={reset}>
                Start again
              </Button>
            </div>
          </div>

          <div className="o-imp-sum">
            <div>
              <b>{fmt(count.all)}</b>
              <span>items</span>
            </div>
            <div className={count.fix ? 'bad' : 'ok'}>
              <b>{fmt(count.fix)}</b>
              <span>{count.fix ? 'to fix' : 'problems'}</span>
            </div>
            {withStore && (
              <>
                <div className="main">
                  <b>{fmt(count.main)}</b>
                  <span>main store</span>
                </div>
                <div className="prod">
                  <b>{fmt(count.production)}</b>
                  <span>production store</span>
                </div>
              </>
            )}
            <div className="ok">
              <b>{check ? fmt(count.new) : '–'}</b>
              <span>new items</span>
            </div>
            <div className="steel">
              <b>{check ? fmt(count.update) : '–'}</b>
              <span>already in stock</span>
            </div>
            {purchase && (
              <div>
                <b>{check ? money(check.value) : '–'}</b>
                <span>stock value</span>
              </div>
            )}
          </div>

          <div className="o-imp-tools">
            <nav className="o-tabs" aria-label="Show rows">
              {(
                [
                  ['all', `All ${count.all}`],
                  ['fix', `To fix ${count.fix}`],
                  ...(withStore
                    ? [
                        ['main', `Main store ${count.main}`],
                        ['production', `Production store ${count.production}`],
                      ]
                    : []),
                  ['new', 'New'],
                  ['update', 'Already in stock'],
                ] as [typeof filter, string][]
              ).map(([f, label]) => (
                <button
                  key={f}
                  type="button"
                  aria-current={filter === f ? 'page' : undefined}
                  onClick={() => {
                    setFilter(f);
                    setPage(0);
                  }}
                  disabled={!check && (f === 'new' || f === 'update')}
                >
                  {label}
                </button>
              ))}
            </nav>
            <div className="o-row" style={{ marginLeft: 'auto', flexWrap: 'wrap' }}>
              <Button size="small" onClick={addRow}>
                <Icon name="plus" size={13} /> Add a row
              </Button>
              {problems.length > 0 && (
                <Button size="small" onClick={fixList}>
                  Download rows to fix
                </Button>
              )}
            </div>
          </div>

          {problems.some((p) => p.line === 1) && <div className="o-banner bad" style={{ margin: 12 }}>{problems.find((p) => p.line === 1)!.messages.join(' ')}</div>}

          <div className="o-scroll">
            <table className="o-table o-imp-grid">
              <thead>
                <tr>
                  <th className="num">#</th>
                  {purchase && <th>Item code</th>}
                  <th>Item name *</th>
                  <th>Unit *</th>
                  <th className="num">Quantity *</th>
                  {purchase && <th className="num">Unit cost</th>}
                  <th>Where it is</th>
                  <th>Result</th>
                  <th aria-label="Remove" />
                </tr>
              </thead>
              <tbody>
                {view.map(({ d, line }) => {
                  const st = filled(d) ? (status.get(line) ?? { kind: 'new' as const, text: check ? '' : 'Ready to check' }) : null;
                  const bad = st?.kind === 'fix';
                  return (
                    <tr key={d.id} className={bad ? 'o-imp-bad' : undefined}>
                      <td className="num faint">
                        {line - 1}
                        {d.from && d.from !== line && <small title="Row in your file">row {d.from}</small>}
                      </td>
                      {purchase && (
                        <td>
                          <input className="o-imp-in code" value={d.code} placeholder="Auto" aria-label={`Row ${line - 1} item code`} onChange={(e) => edit(d.id, { code: e.target.value })} />
                        </td>
                      )}
                      <td>
                        <input className="o-imp-in name" value={d.name} placeholder="e.g. MS plate 10 mm" aria-label={`Row ${line - 1} item name`} onChange={(e) => edit(d.id, { name: e.target.value })} />
                      </td>
                      <td>
                        <input className="o-imp-in unit" value={d.unit} placeholder="kg" list="o-imp-units" aria-label={`Row ${line - 1} unit`} onChange={(e) => edit(d.id, { unit: e.target.value })} />
                      </td>
                      <td className="num">
                        <input className="o-imp-in qty" value={d.qty} inputMode="decimal" placeholder="0" aria-label={`Row ${line - 1} quantity`} onChange={(e) => edit(d.id, { qty: e.target.value })} />
                      </td>
                      {purchase && (
                        <td className="num">
                          {d.store === 'main' ? <input className="o-imp-in qty" value={d.unitCost} inputMode="decimal" placeholder="0.00" aria-label={`Row ${line - 1} unit cost`} onChange={(e) => edit(d.id, { unitCost: e.target.value })} /> : <span className="faint">–</span>}
                        </td>
                      )}
                      <td>
                        <div className="o-imp-where">
                          {withStore ? (
                            <select className={`o-imp-store ${d.store}`} value={d.store} aria-label={`Row ${line - 1} store`} onChange={(e) => edit(d.id, { store: e.target.value as Draft['store'] })}>
                              <option value="main">Main store</option>
                              <option value="production">Production store</option>
                            </select>
                          ) : (
                            <span className={`o-imp-store ${d.store}`}>{STORE_LABEL[d.store]}</span>
                          )}
                          <input className="o-imp-in loc" value={d.location} placeholder="Rack / bay" aria-label={`Row ${line - 1} location`} onChange={(e) => edit(d.id, { location: e.target.value })} />
                        </div>
                      </td>
                      <td className="o-imp-result">
                        {st && (check || bad) ? <Chip tone={STATUS_CHIP[st.kind][0]}>{STATUS_CHIP[st.kind][1]}</Chip> : null}
                        {st?.text && <span className={bad ? 'why' : 'faint'}>{st.text}</span>}
                      </td>
                      <td>
                        <button type="button" className="o-imp-del" onClick={() => remove(d.id)} aria-label={`Remove row ${line - 1}`} title="Remove this row">
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {view.length === 0 && (
                  <tr>
                    <td colSpan={9} className="faint">
                      {filter === 'fix' ? 'Nothing to fix.' : 'No rows here.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <datalist id="o-imp-units">
              {['kg', 'MT', 'nos', 'm', 'l', 'set', 'box', 'roll', 'bag', 'sheet', 'pair', 'sqm', 'lot'].map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>
          </div>

          {pages > 1 && (
            <div className="o-imp-pages">
              <Button size="small" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <span className="faint">
                Page {Math.min(page, pages - 1) + 1} of {pages} · {fmt(shown.length)} rows
              </span>
              <Button size="small" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          )}

          <div className="o-imp-action">
            <span className={count.fix ? 'why' : 'faint'}>
              {count.fix
                ? `Fix ${count.fix} row${count.fix === 1 ? '' : 's'} in the table (or remove them) to continue.`
                : !count.all
                  ? 'Add at least one item.'
                  : check
                    ? `Ready: ${check.added} new, ${check.updated} already in stock${check.same ? `, ${check.same} unchanged` : ''}.`
                    : 'Check against your stock to see what is new and what is already there.'}
            </span>
            {!ready ? (
              <Button variant="primary" disabled={busy || !read.rows.length || count.fix > 0} onClick={() => serverCheck(true)}>
                {busy ? 'Checking…' : 'Check against stock'}
              </Button>
            ) : (
              <Button variant="ok" disabled={busy} onClick={() => setConfirm(true)}>
                Import {fmt(read.rows.length)} items
              </Button>
            )}
          </div>
        </section>
      )}

      {batches.length > 0 && (
        <section className="o-panel flush">
          <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
            <h2>Recent imports</h2>
          </div>
          <table className="o-table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>When</th>
                <th className="num">Items</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.reference}>
                  <td>
                    <strong>{b.reference}</strong>
                  </td>
                  <td>
                    {new Date(b.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    {b.by && (
                      <div className="faint" style={{ fontSize: 11 }}>
                        {b.by}
                      </div>
                    )}
                  </td>
                  <td className="num">{fmt(b.lines)}</td>
                  <td className="num">
                    {b.locked ? (
                      <span className="faint" style={{ fontSize: 12 }} title={b.locked}>
                        Stock has moved: cannot undo
                      </span>
                    ) : (
                      <Button size="small" variant="danger" disabled={busy} onClick={() => setUndoing(b)}>
                        Undo
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <ConfirmDialog open={confirm} title="Import opening stock?" confirmLabel={busy ? 'Importing…' : 'Import'} variant="ok" confirmDisabled={busy} onConfirm={() => serverCheck(false)} onCancel={() => setConfirm(false)}>
        <p style={{ margin: 0 }}>
          {check?.added ?? 0} new item{check?.added === 1 ? '' : 's'} and {check?.updated ?? 0} already in stock (set to the quantity given)
          {withStore ? `: ${count.main} into the main store, ${count.production} into the production store` : ''}. Each line goes in the stock ledger as opening stock, and you can undo the import until stock moves.
        </p>
      </ConfirmDialog>
      <ConfirmDialog open={!!undoing} title="Undo this import?" confirmLabel={busy ? 'Undoing…' : 'Undo import'} variant="danger" confirmDisabled={busy} onConfirm={onUndo} onCancel={() => setUndoing(null)}>
        <p style={{ margin: 0 }}>{undoing?.reference}: quantities go back to what they were, and items the import created are removed. Costs, reorder levels and locations it filled in stay.</p>
      </ConfirmDialog>
    </div>
  );
}
