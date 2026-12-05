'use client';
import { useMemo, useRef, useState, type DragEvent } from 'react';
import { parseCsv } from '@orbit/core/stock-import';
import { Button, Icon } from '@orbit/ui';
import { blankDraft, checkDrafts, draftHours, readCrewSheet, type CrewDraft, type CrewImportContext } from '../crew-import';
import type { CrewView } from '../server';

// Crew timesheets > Upload from Excel. Self-contained: it reads the file, lets the supervisor fix,
// edit or delete rows, then hands the ready rows to the crew sheet (onApply). Nothing is saved here:
// the sheet's own Save and Submit do that, with the same checks as typing the hours in.

type Sheet = unknown[][];
export type CrewImportRow = {
  membershipId: string;
  projectId: string | null;
  costCodeId: string | null;
  hours: number[];
};

async function readFile(file: File): Promise<Sheet> {
  if (/\.csv$/i.test(file.name) || file.type === 'text/csv') return parseCsv(await file.text());
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Upload an Excel file (.xlsx) or a CSV file. Old .xls files: open them in Excel and save as .xlsx.');
  const { readSheet } = await import('read-excel-file/browser');
  return (await readSheet(file)) as Sheet;
}

const h1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

export function CrewImport({
  view,
  rows,
  onApply,
  onClose,
}: {
  view: CrewView;
  /** The sheet as it is now, to fill the template with the crew and their hours. */
  rows: Record<string, Omit<CrewImportRow, 'membershipId'>>;
  onApply: (rows: CrewImportRow[], file: string) => void;
  onClose: () => void;
}) {
  const ctx = useMemo<CrewImportContext>(
    () => ({
      dates: view.days.map((d) => d.date),
      workers: view.workers.map((w) => ({
        membershipId: w.membershipId,
        name: w.name,
        code: w.code,
        editable: w.editable,
      })),
      projects: view.options.projects,
      costCodes: view.options.costCodes,
      stepHours: view.rules.stepHours,
      requireCostCode: view.rules.requireCostCode,
    }),
    [view],
  );
  const fileBox = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<CrewDraft[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [drag, setDrag] = useState(false);
  const [onlyFix, setOnlyFix] = useState(false);

  const checks = useMemo(() => (drafts ? checkDrafts(drafts, ctx) : new Map()), [drafts, ctx]);
  const ready = (drafts ?? []).filter((d) => !checks.get(d.id)?.errors.length);
  const toFix = (drafts ?? []).length - ready.length;
  const hours = ready.reduce((s, d) => s + (checks.get(d.id)?.total ?? 0), 0);
  const shown = (drafts ?? []).filter((d) => !onlyFix || checks.get(d.id)?.errors.length);
  const costFor = (projectId: string) => view.options.costCodes.filter((c) => !c.projectId || c.projectId === projectId);
  const taken = new Set((drafts ?? []).map((d) => d.membershipId).filter(Boolean));

  async function onFile(f: File | undefined) {
    if (!f) return;
    setProblems([]);
    try {
      const read = readCrewSheet(await readFile(f), ctx);
      setFile(f.name);
      setNotes(read.notes);
      if (read.problems.length) {
        setProblems(read.problems);
        setDrafts(null);
      } else {
        setDrafts(read.drafts);
        setOnlyFix(false);
      }
    } catch (e) {
      setProblems([e instanceof Error ? e.message : 'The file could not be read.']);
    } finally {
      if (fileBox.current) fileBox.current.value = '';
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDrag(false);
    void onFile(e.dataTransfer.files?.[0]);
  }

  const edit = (id: number, patch: Partial<CrewDraft>) => setDrafts((all) => (all ?? []).map((d) => (d.id === id ? { ...d, ...patch } : d)));
  const remove = (id: number) => setDrafts((all) => (all ?? []).filter((d) => d.id !== id));
  const setDay = (d: CrewDraft, i: number, v: string) => edit(d.id, { hours: d.hours.map((x, j) => (j === i ? v : x)) });

  /** This week's crew sheet as Excel: the crew, their codes and hours so far. Fill it and upload it back. */
  async function template() {
    const { default: write } = await import('write-excel-file/browser');
    const bold = { fontWeight: 'bold' as const, backgroundColor: '#E8EEF5' };
    const project = (id: string | null) => view.options.projects.find((p) => p.id === id)?.code ?? '';
    const cost = (id: string | null) => view.options.costCodes.find((c) => c.id === id)?.code ?? '';
    const head = ['Employee code', 'Worker', 'Project', 'Cost code', ...view.days.map((d) => `${d.name.slice(0, 3)} ${d.date}`)].map((value) => ({ value, ...bold }));
    const body = view.workers.map((w) => {
      const r = rows[w.membershipId] ?? w.row;
      return [w.code ?? '', w.name, project(r.projectId), cost(r.costCodeId), ...r.hours].map((value) => ({ value: value === 0 ? undefined : value }));
    });
    const lists = [
      [
        { value: 'Project code', ...bold },
        { value: 'Project', ...bold },
        { value: 'Cost code', ...bold },
        { value: 'Cost code name', ...bold },
      ],
      ...view.options.projects.flatMap((p) => {
        const codes = view.options.costCodes.filter((c) => c.projectId === p.id || !c.projectId);
        return (codes.length ? codes : [null]).map((c) => [{ value: p.code }, { value: p.name }, { value: c?.code ?? '' }, { value: c?.name ?? '' }]);
      }),
    ];
    const help = [
      [{ value: 'How to fill the crew sheet', fontWeight: 'bold' as const }],
      [
        {
          value: 'One row per worker. Hours per day as a number (8, 7.5) or time (8:30). Leave a day empty for no hours.',
        },
      ],
      [
        {
          value: 'Workers are matched by Employee code, then by name. Project and Cost code by their code (see the Projects sheet).',
        },
      ],
      [
        {
          value: 'A daily log works too: columns Date, Worker, Hours (and Project), one row per worker per day.',
        },
      ],
      [
        {
          value: `Week ${view.weekNumber}, ${view.rangeLabel}. Upload it back on Crew timesheets > Upload Excel, check the rows, then Save and Submit.`,
        },
      ],
    ];
    await write(
      [
        {
          data: [head, ...body],
          sheet: 'Crew hours',
          columns: [{ width: 14 }, { width: 26 }, { width: 12 }, { width: 12 }, ...view.days.map(() => ({ width: 15 }))],
          stickyRowsCount: 1,
        },
        {
          data: lists,
          sheet: 'Projects',
          columns: [{ width: 14 }, { width: 32 }, { width: 12 }, { width: 30 }],
        },
        { data: help, sheet: 'How to fill', columns: [{ width: 110 }] },
      ],
      {},
    ).toFile(`Crew hours, week ${view.weekNumber} (${view.lead.name}).xlsx`);
  }

  function apply() {
    onApply(
      ready.map((d) => ({
        membershipId: d.membershipId,
        projectId: d.projectId || null,
        costCodeId: d.costCodeId || null,
        hours: draftHours(d, view.rules.stepHours),
      })),
      file ?? 'the file',
    );
    const left = (drafts ?? []).filter((d) => checks.get(d.id)?.errors.length);
    if (left.length) {
      setDrafts(left);
      setOnlyFix(true);
    } else onClose();
  }

  return (
    <section className="o-panel flush ts-imp" aria-label="Upload crew hours from Excel">
      <div className="o-imp-bar">
        <div>
          <strong>Upload crew hours from Excel</strong>
          <div className="faint">
            Week {view.weekNumber}, {view.rangeLabel}. Nothing is saved until you press Save on the sheet.
          </div>
        </div>
        <div className="o-row" style={{ flexWrap: 'wrap' }}>
          <Button size="small" onClick={() => void template()}>
            <Icon name="download" size={14} /> This week as Excel
          </Button>
          <Button size="small" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      {!drafts && (
        <div style={{ padding: 16 }}>
          <div
            className={`o-imp-zone${drag ? ' drag' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={onDrop}
          >
            <span className="o-imp-zone-ico" aria-hidden>
              <Icon name="file" size={26} />
            </span>
            <h2>Drop your crew sheet here</h2>
            <p>
              Excel (.xlsx) or CSV. Your own sheet works: a column per day (Mon … Sun or the dates), or a daily log with Date and Hours columns. Download this week as Excel to start from your crew
              list.
            </p>
            <div className="o-row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
              <Button variant="primary" onClick={() => fileBox.current?.click()}>
                Choose file
              </Button>
              <Button onClick={() => void template()}>Download this week as Excel</Button>
            </div>
            <input ref={fileBox} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
            <ul className="o-imp-rules">
              <li>Matched by employee code, then name</li>
              <li>Every row can be edited or deleted before it goes on the sheet</li>
              <li>Same checks as typing: 0–24 h a day, double entry, overtime</li>
            </ul>
          </div>
          {problems.length > 0 && (
            <div className="o-banner bad" role="alert" style={{ marginTop: 12 }}>
              {file && <strong>{file}: </strong>}
              {problems.join(' ')}
            </div>
          )}
        </div>
      )}

      {drafts && (
        <>
          <div className="o-imp-sum">
            <div>
              <b>{drafts.length}</b>
              <span>Rows from {file}</span>
            </div>
            <div className="ok">
              <b>{ready.length}</b>
              <span>Ready for the sheet</span>
            </div>
            <div className={toFix ? 'bad' : ''}>
              <b>{toFix}</b>
              <span>To fix</span>
            </div>
            <div className="steel">
              <b>{h1(hours)}</b>
              <span>Hours in ready rows</span>
            </div>
          </div>
          {notes.length > 0 && (
            <div className="o-banner info" style={{ margin: '12px 16px 0' }}>
              {notes.join(' ')}
            </div>
          )}
          <div className="o-imp-bar">
            <nav className="o-tabs" aria-label="Show rows">
              <button type="button" aria-current={!onlyFix ? 'page' : undefined} onClick={() => setOnlyFix(false)}>
                All {drafts.length}
              </button>
              <button type="button" aria-current={onlyFix ? 'page' : undefined} onClick={() => setOnlyFix(true)}>
                To fix {toFix}
              </button>
            </nav>
            <span className="faint">Change anything in the table. Delete rows you don’t want.</span>
          </div>
          <div className="o-scroll">
            <table className="ts-crew-grid ts-imp-grid">
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  <th scope="col">Worker</th>
                  <th scope="col">Project and cost code</th>
                  {view.days.map((d) => (
                    <th key={d.date} scope="col" className={`day${d.weeklyOff ? ' off' : ''}`}>
                      {d.name.slice(0, 3)}
                      <span>{d.label}</span>
                    </th>
                  ))}
                  <th scope="col" className="num">
                    Total
                  </th>
                  <th scope="col">Check</th>
                  <th scope="col" aria-label="Delete" />
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => {
                  const c = checks.get(d.id);
                  const bad = !!c?.errors.length;
                  return (
                    <tr key={d.id} className={bad ? 'fix' : ''}>
                      <td className="muted">{d.line ?? 'New'}</td>
                      <td className="who">
                        <select
                          className="o-select"
                          value={d.membershipId}
                          aria-label={`Worker, row ${d.line ?? 'new'}`}
                          aria-invalid={!d.membershipId}
                          onChange={(e) => edit(d.id, { membershipId: e.target.value })}
                        >
                          <option value="">Choose worker…</option>
                          {view.workers.map((w) => (
                            <option key={w.membershipId} value={w.membershipId} disabled={!w.editable || (taken.has(w.membershipId) && w.membershipId !== d.membershipId)}>
                              {w.name}
                              {w.code ? ` (${w.code})` : ''}
                              {!w.editable ? ' · submitted' : ''}
                            </option>
                          ))}
                        </select>
                        {d.source && d.source !== view.workers.find((w) => w.membershipId === d.membershipId)?.name && <span className="hint">In file: {d.source}</span>}
                      </td>
                      <td className="proj">
                        <select
                          className="o-select"
                          value={d.projectId}
                          aria-label={`Project, row ${d.line ?? 'new'}`}
                          onChange={(e) =>
                            edit(d.id, {
                              projectId: e.target.value,
                              costCodeId: '',
                            })
                          }
                        >
                          <option value="">Project…</option>
                          {view.options.projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.code} {p.name}
                            </option>
                          ))}
                        </select>
                        <select className="o-select" value={d.costCodeId} aria-label={`Cost code, row ${d.line ?? 'new'}`} onChange={(e) => edit(d.id, { costCodeId: e.target.value })}>
                          <option value="">{view.rules.requireCostCode ? 'Cost code…' : 'Cost code (optional)'}</option>
                          {costFor(d.projectId).map((cc) => (
                            <option key={cc.id} value={cc.id}>
                              {cc.code} {cc.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      {view.days.map((day, i) => (
                        <td key={day.date} className={`day${day.weeklyOff ? ' off' : ''}`}>
                          <input
                            className="o-input"
                            inputMode="decimal"
                            value={d.hours[i]}
                            placeholder="0"
                            aria-label={`Row ${d.line ?? 'new'}, ${day.name} ${day.label}`}
                            onChange={(e) => setDay(d, i, e.target.value)}
                            onFocus={(e) => e.target.select()}
                          />
                        </td>
                      ))}
                      <td className="num">
                        <strong>{h1(c?.total ?? 0)}</strong>
                      </td>
                      <td className="check">
                        {bad ? <span className="bad">{c?.errors.join(' ')}</span> : c?.warnings.length ? <span className="warn">{c.warnings.join(' ')}</span> : <span className="ok">Ready</span>}
                      </td>
                      <td>
                        <button type="button" className="o-link danger" onClick={() => remove(d.id)} aria-label={`Delete row ${d.line ?? 'new'}`} title="Delete this row">
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={view.days.length + 6} className="muted" style={{ padding: 16 }}>
                      {drafts.length ? 'Nothing to fix.' : 'All rows deleted. Add a row or choose another file.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="o-imp-bar" style={{ borderBottom: 0 }}>
            <div className="o-row" style={{ flexWrap: 'wrap' }}>
              <Button size="small" onClick={() => setDrafts([...(drafts ?? []), blankDraft()])}>
                <Icon name="plus" size={14} /> Add row
              </Button>
              <Button size="small" onClick={() => (setDrafts(null), setFile(null), setProblems([]), setNotes([]))}>
                Choose another file
              </Button>
            </div>
            <div className="o-row" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
              {toFix > 0 && ready.length > 0 && <span className="faint">{toFix} to fix stay here after you apply.</span>}
              <Button variant="primary" disabled={!ready.length} onClick={apply}>
                Put {ready.length} {ready.length === 1 ? 'row' : 'rows'} on the sheet
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
