'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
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
import { Chip } from './StatusChip';
import { useToast } from './Toast';

// Opening stock import, shared by the Purchase store and the Production store:
// 1. download the template (or use the company's own sheet), 2. upload Excel or CSV, 3. check the
// column matching, 4. preview what happens to each row (new, update, to fix), 5. import all or
// nothing. The latest imports can be undone until stock moves.

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
type Sheet = unknown[][];
type Status = { kind: 'new' | 'update' | 'same' | 'fix'; text: string };

const PREVIEW_ROWS = 300;
const STATUS_CHIP = {
  new: ['ok', 'New'],
  update: ['steel', 'Update'],
  same: ['grey', 'No change'],
  fix: ['bad', 'Fix'],
} as const;

async function readFile(file: File): Promise<Sheet> {
  if (/\.csv$/i.test(file.name) || file.type === 'text/csv') return parseCsv(await file.text());
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Upload an Excel file (.xlsx) or a CSV file. Old .xls files: open in Excel and save as .xlsx.');
  const { readSheet } = await import('read-excel-file/browser');
  return (await readSheet(file)) as Sheet;
}

function fmt(v: number) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(v);
}

export function StockImport({
  target,
  withStore = false,
  currency,
  stockHref,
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
  batches: StockImportBatch[];
  run: (input: { rows: StockImportRow[]; dryRun: boolean }) => Promise<Result<StockImportResult>>;
  undo: (input: { reference: string }) => Promise<Result<{ ok: true; items: number }>>;
}) {
  const router = useRouter();
  const toast = useToast();
  const columns = useMemo(() => stockColumns(target, withStore), [target, withStore]);
  const [file, setFile] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<Partial<Record<StockField, number>>>({});
  const [check, setCheck] = useState<StockImportResult | null>(null);
  const [done, setDone] = useState<StockImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [undoing, setUndoing] = useState<StockImportBatch | null>(null);
  const [filter, setFilter] = useState<'all' | 'fix' | 'new' | 'update'>('all');

  const headers = sheet?.[0]?.map((h, i) => String(h ?? '').trim() || `Column ${i + 1}`) ?? [];
  const missing = columns.filter((c) => c.required && mapping[c.field] === undefined);
  const read = useMemo(() => (sheet && !missing.length ? readStockRows(sheet, mapping, target, withStore) : null), [sheet, mapping, target, withStore, missing.length]);
  const problems: StockImportProblem[] = [...(read?.problems ?? []), ...(check?.problems ?? [])];
  // The company's currency symbol (₹, $, £) as set in Purchase → Money and numbering.
  const money = (v: number) => (currency ? `${currency}${new Intl.NumberFormat(currency === '₹' ? 'en-IN' : 'en-US', { maximumFractionDigits: 2 }).format(v)}` : fmt(v));

  const status = new Map<number, Status>();
  for (const a of check?.actions ?? []) status.set(a.line, { kind: a.kind, text: a.action });
  for (const p of problems) status.set(p.line, { kind: 'fix', text: p.messages.join('. ') });
  const lines = [
    ...(read?.rows ?? []).map((r) => ({
      line: r.line,
      row: r as StockImportRow | null,
    })),
    ...problems.filter((p) => p.line > 1).map((p) => ({ line: p.line, row: null })),
  ]
    .filter((v, i, all) => all.findIndex((x) => x.line === v.line) === i)
    .sort((a, b) => a.line - b.line);
  const shown = lines.filter((l) => filter === 'all' || status.get(l.line)?.kind === filter);

  function reset() {
    setFile(null);
    setSheet(null);
    setCheck(null);
    setDone(null);
    setFilter('all');
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    reset();
    try {
      const data = (await readFile(f)).filter((r, i) => i === 0 || r.some((v) => v !== null && v !== undefined && String(v).trim() !== ''));
      if (data.length < 2) throw new Error('The file has no rows under the header row.');
      setFile(f.name);
      setSheet(data);
      setMapping(guessMapping(data[0], columns));
    } catch (e) {
      toast(e instanceof Error ? e.message : 'This file could not be read', 'bad');
    }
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
      if (res.data.problems.length) toast(`${res.data.problems.length} row${res.data.problems.length === 1 ? '' : 's'} to fix. Nothing was saved.`, 'bad');
      return;
    }
    setDone(res.data);
    setSheet(null);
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
    const head = columns.map((c) => ({
      value: `${c.label}${c.required ? ' *' : ''}`,
      fontWeight: 'bold' as const,
      backgroundColor: '#E8EEF5',
    }));
    const example = columns.map((c) => ({ value: c.example }));
    const example2 = columns.map((c) => ({
      value: (
        {
          code: 'WR-315',
          name: 'Welding rod E6013 3.15 mm',
          category: 'Consumables',
          unit: 'box',
          qty: 40,
          unitCost: 1450,
          reorderLevel: 10,
          location: 'Rack C1',
          store: withStore ? 'Production store' : '',
        } as Record<StockField, string | number>
      )[c.field],
    }));
    const help = [
      [
        { value: 'Column', fontWeight: 'bold' as const },
        { value: 'Required', fontWeight: 'bold' as const },
        { value: 'What to enter', fontWeight: 'bold' as const },
      ],
      ...columns.map((c) => [{ value: c.label }, { value: c.required ? 'Yes' : 'No' }, { value: c.help }]),
      [],
      [
        {
          value: 'Replace the two example rows with your stock. One row per item. Up to 5,000 rows per file.',
        },
      ],
      [
        {
          value: 'Your own sheet works too: SteelConnect360 matches its column names when you upload it.',
        },
      ],
    ];
    await write(
      [
        {
          data: [head, example, example2],
          sheet: 'Opening stock',
          columns: columns.map((c) => ({
            width: c.field === 'name' ? 34 : c.field === 'store' ? 18 : 15,
          })),
          stickyRowsCount: 1,
        },
        {
          data: help,
          sheet: 'How to fill',
          columns: [{ width: 18 }, { width: 10 }, { width: 80 }],
        },
      ],
      {},
    ).toFile(`Opening stock template (${target === 'purchase' ? 'Purchase' : 'Production'} store).xlsx`);
  }

  async function fixList() {
    if (!sheet) return;
    const { default: write } = await import('write-excel-file/browser');
    const bad = new Map(problems.map((p) => [p.line, p.messages.join('. ')]));
    const data = [
      [
        ...sheet[0].map((h) => ({
          value: String(h ?? ''),
          fontWeight: 'bold' as const,
        })),
        { value: 'Row', fontWeight: 'bold' as const },
        { value: 'To fix', fontWeight: 'bold' as const },
      ],
      ...[...bad.keys()]
        .filter((line) => line > 1)
        .sort((a, b) => a - b)
        .map((line) => [
          ...(sheet[line - 1] ?? []).map((v) => ({
            value: v === null || v === undefined ? undefined : typeof v === 'number' ? v : String(v),
          })),
          { value: line },
          { value: bad.get(line), color: '#B42318' },
        ]),
    ];
    await write(data, { sheet: 'To fix', stickyRowsCount: 1 }).toFile('Opening stock - rows to fix.xlsx');
  }

  const counts = {
    rows: lines.length,
    fix: problems.filter((p) => p.line > 1).length + (problems.some((p) => p.line === 1) ? 1 : 0),
    new: check ? check.added : 0,
    update: check ? check.updated : 0,
  };
  const ready = !!check && !problems.length && !!read?.rows.length;

  return (
    <div className="o-stack">
      {done && (
        <div className="o-banner ok" role="status">
          <strong>Opening stock imported.</strong> {done.added} new item
          {done.added === 1 ? '' : 's'}, {done.updated} updated
          {done.toProduction ? `, ${done.toProduction} into the production store` : ''}
          {done.value ? `, stock value ${money(done.value)}` : ''}. Reference: {done.reference}. <a href={stockHref}>Open the stock list</a>
        </div>
      )}

      <section className="o-panel">
        <ol className="o-imp-steps">
          <li className={sheet ? 'done' : 'on'}>
            <strong>1. Your stock file</strong>
            <span>Excel (.xlsx) or CSV, one row per item</span>
          </li>
          <li className={sheet && !missing.length ? 'done' : sheet ? 'on' : ''}>
            <strong>2. Match the columns</strong>
            <span>Your own column names work</span>
          </li>
          <li className={ready ? 'done' : read ? 'on' : ''}>
            <strong>3. Check and import</strong>
            <span>All or nothing, can be undone</span>
          </li>
        </ol>
        <div className="o-imp-drop">
          <div>
            <h2 style={{ margin: '0 0 4px' }}>Upload opening stock</h2>
            <p className="faint" style={{ margin: 0 }}>
              {target === 'purchase'
                ? withStore
                  ? 'Main store and production store in one file: use the Store column for material already on the shop floor.'
                  : 'Items, quantities and costs of your main store.'
                : 'What is in your shop-floor store today.'}{' '}
              An item already in stock is set to the quantity in the file.
            </p>
          </div>
          <div className="o-row" style={{ flexWrap: 'wrap' }}>
            <Button onClick={template}>Download template</Button>
            <label className="o-btn primary" style={{ cursor: 'pointer' }}>
              {file ? 'Choose another file' : 'Choose file'}
              <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
          </div>
        </div>
        {file && (
          <p style={{ margin: '12px 0 0', fontSize: 13 }}>
            <strong>{file}</strong> <span className="faint">· {fmt((sheet?.length ?? 1) - 1)} rows</span>
            {(sheet?.length ?? 0) - 1 > MAX_IMPORT_ROWS && (
              <span className="o-chip bad" style={{ marginLeft: 8 }}>
                Over {fmt(MAX_IMPORT_ROWS)} rows: split the file
              </span>
            )}
          </p>
        )}
      </section>

      {sheet && (
        <section className="o-panel">
          <div className="o-panel-head">
            <h2>Match the columns</h2>
            <span className="faint" style={{ fontSize: 12 }}>
              Guessed from your header row. * required
            </span>
          </div>
          <div className="o-imp-map">
            {columns.map((c) => (
              <label key={c.field} className="o-field">
                {c.label}
                {c.required ? ' *' : ''}
                <select
                  className="o-input"
                  value={mapping[c.field] ?? ''}
                  onChange={(e) => {
                    setCheck(null);
                    setMapping((m) => ({
                      ...m,
                      [c.field]: e.target.value === '' ? undefined : Number(e.target.value),
                    }));
                  }}
                  aria-invalid={c.required && mapping[c.field] === undefined}
                >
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
          {missing.length > 0 && (
            <div className="o-banner bad" style={{ marginTop: 12 }}>
              Choose the column for: {missing.map((c) => c.label).join(', ')}.
            </div>
          )}
        </section>
      )}

      {read && (
        <section className="o-panel flush">
          <div className="o-imp-sum">
            <div>
              <b>{fmt(counts.rows)}</b>
              <span>rows</span>
            </div>
            <div className={counts.fix ? 'bad' : ''}>
              <b>{fmt(counts.fix)}</b>
              <span>to fix</span>
            </div>
            <div className="ok">
              <b>{check ? fmt(counts.new) : '-'}</b>
              <span>new items</span>
            </div>
            <div className="steel">
              <b>{check ? fmt(counts.update) : '-'}</b>
              <span>updates</span>
            </div>
            {target === 'purchase' && (
              <div>
                <b>{check ? money(check.value) : '-'}</b>
                <span>stock value</span>
              </div>
            )}
            {withStore && (
              <div>
                <b>{fmt(read.rows.filter((r) => r.store === 'production').length)}</b>
                <span>to production store</span>
              </div>
            )}
          </div>
          <div
            className="o-row"
            style={{
              padding: '10px 16px',
              borderBottom: '1px solid var(--line-2)',
              flexWrap: 'wrap',
            }}
          >
            <nav className="o-tabs" aria-label="Show rows">
              {(['all', 'fix', 'new', 'update'] as const).map((f) => (
                <button key={f} type="button" aria-current={filter === f ? 'page' : undefined} onClick={() => setFilter(f)} disabled={!check && (f === 'new' || f === 'update')}>
                  {f === 'all' ? 'All rows' : f === 'fix' ? 'To fix' : f === 'new' ? 'New' : 'Updates'}
                </button>
              ))}
            </nav>
            <div className="o-row" style={{ marginLeft: 'auto', flexWrap: 'wrap' }}>
              {problems.length > 0 && <Button onClick={fixList}>Download rows to fix</Button>}
              {!check || problems.length ? (
                <Button variant="primary" disabled={busy || !read.rows.length || read.problems.length > 0} onClick={() => serverCheck(true)}>
                  {busy ? 'Checking…' : read.problems.length ? 'Fix the rows first' : 'Check against stock'}
                </Button>
              ) : (
                <Button variant="ok" disabled={busy} onClick={() => setConfirm(true)}>
                  Import {fmt(read.rows.length)} rows
                </Button>
              )}
            </div>
          </div>
          {problems.some((p) => p.line === 1) && (
            <div className="o-banner bad" style={{ margin: 12 }}>
              {problems.find((p) => p.line === 1)!.messages.join(' ')}
            </div>
          )}
          <div className="o-scroll" style={{ maxHeight: 520 }}>
            <table className="o-table">
              <thead>
                <tr>
                  <th className="num">Row</th>
                  {target === 'purchase' && <th>Code</th>}
                  <th>Item</th>
                  <th className="num">Quantity</th>
                  {target === 'purchase' && <th className="num">Unit cost</th>}
                  {withStore && <th>Store</th>}
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, PREVIEW_ROWS).map(({ line, row }) => {
                  const st = status.get(line) ?? {
                    kind: 'new' as const,
                    text: 'Ready to check',
                  };
                  const raw = sheet?.[line - 1] ?? [];
                  const cell = (f: StockField) => (mapping[f] === undefined ? '' : String(raw[mapping[f]!] ?? ''));
                  return (
                    <tr key={line} className={st.kind === 'fix' ? 'o-imp-bad' : undefined}>
                      <td className="num faint">{line}</td>
                      {target === 'purchase' && <td>{row ? (row.code ?? <span className="faint">auto</span>) : cell('code')}</td>}
                      <td>
                        <strong>{row?.name ?? cell('name')}</strong>
                        {row?.location && (
                          <div className="faint" style={{ fontSize: 11 }}>
                            {row.location}
                          </div>
                        )}
                      </td>
                      <td className="num nw">{row ? `${fmt(row.qty)} ${row.unit}` : `${cell('qty')} ${cell('unit')}`}</td>
                      {target === 'purchase' && <td className="num">{row?.unitCost != null && row.store === 'main' ? money(row.unitCost) : '-'}</td>}
                      {withStore && <td>{row ? (row.store === 'production' ? 'Production' : 'Main') : cell('store')}</td>}
                      <td>
                        {check || st.kind === 'fix' ? <Chip tone={STATUS_CHIP[st.kind][0]}>{STATUS_CHIP[st.kind][1]}</Chip> : null}{' '}
                        <span style={{ fontSize: 12 }} className={st.kind === 'fix' ? undefined : 'faint'}>
                          {st.text}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={7} className="faint">
                      No rows here.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {shown.length > PREVIEW_ROWS && (
            <p className="faint" style={{ fontSize: 12, padding: '8px 16px', margin: 0 }}>
              Showing the first {PREVIEW_ROWS} of {fmt(shown.length)} rows. All rows are imported.
            </p>
          )}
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
                    {new Date(b.at).toLocaleString('en-GB', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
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

      <ConfirmDialog
        open={confirm}
        title="Import opening stock?"
        confirmLabel={busy ? 'Importing…' : 'Import'}
        variant="ok"
        confirmDisabled={busy}
        onConfirm={() => serverCheck(false)}
        onCancel={() => setConfirm(false)}
      >
        <p style={{ margin: 0 }}>
          {check?.added ?? 0} new item{check?.added === 1 ? '' : 's'} and {check?.updated ?? 0} update{check?.updated === 1 ? '' : 's'}
          {withStore && read ? `, ${read.rows.filter((r) => r.store === 'production').length} into the production store` : ''}. Each line goes in the stock ledger as opening stock. You can undo the
          import until stock moves.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={!!undoing}
        title="Undo this import?"
        confirmLabel={busy ? 'Undoing…' : 'Undo import'}
        variant="danger"
        confirmDisabled={busy}
        onConfirm={onUndo}
        onCancel={() => setUndoing(null)}
      >
        <p style={{ margin: 0 }}>{undoing?.reference}: quantities go back to what they were, and items the import created are removed. Costs, reorder levels and locations it filled in stay.</p>
      </ConfirmDialog>
    </div>
  );
}
