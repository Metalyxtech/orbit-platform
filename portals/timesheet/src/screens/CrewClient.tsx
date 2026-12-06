'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Button, ConfirmDialog, EmptyState, Field, StatusChip, Toggle, TopBar, useToast } from '@orbit/ui';
import { addWorkerAction, findWorkersAction, giveLoginAction, linkWorkerAction, saveCrewAction, setCrewSettingsAction, submitCrewAction, unlinkWorkerAction } from '../actions';
import { computeTotals, round2 } from '../calc';
import type { CrewSubmitResult, CrewView, CrewWorker, WorkerMatch } from '../server';
import { CrewImport, type CrewImportRow } from './CrewImport';
import { NoProjects } from './NoProjects';

type Row = CrewWorker['row'];

const fmt = (n: number) => (n ? n.toFixed(1) : '');
const total = (hours: number[]) => round2(hours.reduce((s, h) => s + h, 0));

/** What the day is for this worker (roster, leave, holiday), shown under the hours box. */
function dayHint(w: CrewWorker, d: number, weeklyOff: boolean) {
  const p = w.plan[d];
  if (p?.holiday) return p.holiday;
  if (p?.kind === 'leave') return 'Leave';
  if (p?.kind === 'off') return 'Day off';
  if (p?.kind === 'shift') return p.shiftName ?? 'Shift';
  return weeklyOff ? 'Weekly off' : '';
}

/** Hours someone else entered for this worker on a day: other supervisors, or the worker. */
const elsewhere = (w: CrewWorker, d: number) => w.own[d] + w.others.reduce((s, o) => s + o.hours[d], 0);
/** Who else entered hours on a day, in words ("Sreeja Das 8 h, the worker 2 h"). */
const whoElse = (w: CrewWorker, d: number) =>
  [...w.others.filter((o) => o.hours[d] > 0).map((o) => `${o.by} ${fmt(o.hours[d])} h`), ...(w.own[d] > 0 ? [`the worker ${fmt(w.own[d])} h`] : [])].join(', ');

/** A day with no work planned: holiday, leave, day off, or weekly off with nothing rostered. */
const restDay = (w: CrewWorker, d: number, weeklyOff: boolean) => {
  const p = w.plan[d];
  return !!p?.holiday || p?.kind === 'leave' || p?.kind === 'off' || (weeklyOff && p?.kind !== 'shift');
};

/**
 * Team > Crew timesheets: the supervisor enters the week for everyone in their crew on one sheet,
 * one row per worker. Totals and overtime update as you type; Save keeps a draft; Submit sends the
 * chosen weeks for approval (the supervisor's own approval is given by submitting).
 */
export function CrewClient({ view }: { view: CrewView }) {
  const router = useRouter();
  const toast = useToast();
  const initial = useMemo(() => Object.fromEntries(view.workers.map((w) => [w.membershipId, w.row])), [view.workers]);
  const [rows, setRows] = useState<Record<string, Row>>(initial);
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [bulkProject, setBulkProject] = useState<string>('');
  const [bulkCost, setBulkCost] = useState<string>('');
  const [submitOpen, setSubmitOpen] = useState(false);
  const [note, setNote] = useState('');
  const [result, setResult] = useState<CrewSubmitResult | null>(null);
  const [adding, setAdding] = useState(false);
  const blank = { name: '', title: '', employeeCode: '', phone: '', email: '', employmentType: 'permanent' as 'permanent' | 'contract' | 'trainee' | 'intern' };
  const [worker, setWorker] = useState(blank);
  const [login, setLogin] = useState<{ id: string; name: string; email: string } | null>(null);
  const [splitOk, setSplitOk] = useState(false);
  const [matches, setMatches] = useState<WorkerMatch[]>([]);
  const [confirmNew, setConfirmNew] = useState(false);
  const [importing, setImporting] = useState(false);
  /** The rows as they were before the last upload, so it can be undone until saved. */
  const [undo, setUndo] = useState<{ file: string; rows: Record<string, Row>; ids: string[]; dirty: Set<string> } | null>(null);
  const [clearing, setClearing] = useState<CrewWorker | null>(null);
  const ofId = view.lead.mine ? null : view.lead.membershipId;

  // As the supervisor types a name in Add worker, show people already in the company with that
  // name, so the same worker is shared between supervisors instead of being added twice.
  useEffect(() => {
    const q = worker.name.trim();
    if (!adding || q.length < 2) return setMatches([]);
    let live = true;
    const t = setTimeout(async () => {
      const res = await findWorkersAction({ q, of: ofId });
      if (live && res.ok) setMatches(res.data);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [worker.name, adding, ofId]);
  const sameName = matches.some((m) => m.name.trim().toLowerCase() === worker.name.trim().toLowerCase());

  const of = view.lead.mine ? '' : `&of=${view.lead.membershipId}`;
  const editable = view.workers.filter((w) => w.editable);
  const costFor = (projectId: string | null) => view.options.costCodes.filter((c) => !c.projectId || c.projectId === projectId);

  // Unsaved hours are never lost by closing the tab by mistake.
  useEffect(() => {
    if (!dirty.size) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const totalsOf = (w: CrewWorker) => {
    const r = rows[w.membershipId];
    const grid = [{ key: 'crew', projectId: r.projectId, costCodeId: r.costCodeId, hours: r.hours }];
    if (w.own.some((h) => h > 0)) grid.push({ key: 'own', projectId: null, costCodeId: null, hours: w.own });
    w.others.forEach((o, i) => grid.push({ key: `other${i}`, projectId: null, costCodeId: null, hours: o.hours }));
    return computeTotals(grid, view.rules, w.plan, view.weekStart);
  };

  function change(ids: string[], fn: (r: Row, w: CrewWorker) => Row) {
    setRows((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        const w = view.workers.find((x) => x.membershipId === id);
        if (w?.editable) next[id] = fn(prev[id], w);
      }
      return next;
    });
    setDirty((prev) => new Set([...prev, ...ids.filter((id) => view.workers.find((x) => x.membershipId === id)?.editable)]));
  }

  const setHour = (id: string, d: number, raw: string) => {
    const n = raw === '' ? 0 : Number(raw.replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > 24) return;
    change([id], (r) => ({ ...r, hours: r.hours.map((h, i) => (i === d ? round2(n) : h)) }));
  };

  const targets = () => (picked.size ? [...picked] : editable.map((w) => w.membershipId));

  /**
   * Standard hours on each working day that is still empty (not on leave, holiday or a day off):
   * the rostered shift's hours, else a standard day. Counting by the week, a standard day is never
   * more than the week's standard spread over the working days, so filling never makes overtime.
   */
  function fillStandard() {
    const ids = targets();
    const workdays = Math.max(1, 7 - view.rules.weeklyOff.length);
    const step = view.rules.stepHours || 0.25;
    const perDay =
      view.rules.overtimeMode === 'week'
        ? Math.floor(Math.min(view.rules.stdDayHours, view.rules.stdWeekHours / workdays) / step) * step
        : view.rules.stdDayHours;
    change(ids, (r, w) => ({
      ...r,
      hours: r.hours.map((h, d) => {
        if (h > 0 || restDay(w, d, view.days[d].weeklyOff)) return h;
        return w.plan[d]?.kind === 'shift' && w.plan[d]?.hours ? (w.plan[d].hours as number) : round2(perDay);
      }),
    }));
    toast(`Standard hours filled for ${ids.length} ${ids.length === 1 ? 'worker' : 'workers'}. Change any day that was different.`);
  }

  function applyProject() {
    if (!bulkProject) return toast('Choose a project first.', 'bad');
    const ids = targets();
    change(ids, (r) => ({ ...r, projectId: bulkProject, costCodeId: bulkCost || null }));
    toast(`Project set for ${ids.length} ${ids.length === 1 ? 'worker' : 'workers'}.`);
  }

  function clearHours() {
    const ids = targets();
    change(ids, (r) => ({ ...r, hours: Array(7).fill(0) }));
  }

  /** Rows from an uploaded sheet go on the crew sheet as unsaved changes. */
  function applyImport(all: CrewImportRow[], file: string) {
    // Workers just added to the crew from the file are not on this sheet yet: save straight away.
    if (all.some((x) => !rows[x.membershipId])) return void saveImport(all, file);
    // Rows that match the sheet already (a re-uploaded template) change nothing and stay unmarked.
    const same = (x: CrewImportRow, r: Row) => x.projectId === r.projectId && x.costCodeId === r.costCodeId && x.hours.every((h, d) => h === r.hours[d]);
    const list = all.filter((x) => !same(x, rows[x.membershipId]));
    if (!list.length) return toast(`Nothing changed: ${file} matches the sheet.`);
    const ids = list.map((r) => r.membershipId);
    setUndo({ file, rows: Object.fromEntries(ids.map((id) => [id, rows[id]])), ids, dirty });
    const byId = new Map(list.map((r) => [r.membershipId, r]));
    change(ids, (r, w) => {
      const x = byId.get(w.membershipId);
      return x ? { projectId: x.projectId, costCodeId: x.costCodeId, hours: x.hours } : r;
    });
    toast(`${list.length} ${list.length === 1 ? 'worker' : 'workers'} filled from ${file}. Check the sheet, then Save.`);
  }

  /** Saves the uploaded rows together with any unsaved changes on the sheet, then reloads it. */
  async function saveImport(list: CrewImportRow[], file: string) {
    setBusy(true);
    const byId = new Map<string, CrewImportRow>([...dirty].map((id) => [id, { membershipId: id, ...rows[id] }]));
    for (const x of list) byId.set(x.membershipId, x);
    const res = await saveCrewAction({ weekStart: view.weekStart, of: ofId, rows: [...byId.values()] });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    setDirty(new Set());
    setUndo(null);
    setImporting(false);
    toast(`${res.data.saved} ${res.data.saved === 1 ? 'timesheet' : 'timesheets'} saved from ${file}, new workers included. Check the sheet, then Submit.`);
    router.refresh();
  }

  function undoImport() {
    if (!undo) return;
    setRows((prev) => ({ ...prev, ...undo.rows }));
    setDirty(undo.dirty);
    toast(`Upload of ${undo.file} undone.`);
    setUndo(null);
  }

  /** Deletes a worker's hours for the week on this sheet (saved with Save). */
  function clearWorker(w: CrewWorker) {
    change([w.membershipId], (r) => ({ ...r, hours: Array(7).fill(0) }));
    setClearing(null);
    toast(`${w.name}’s hours cleared. Save to delete them from the timesheet.`);
  }

  async function save(quiet = false) {
    if (!dirty.size) return true;
    setBusy(true);
    const res = await saveCrewAction({
      weekStart: view.weekStart,
      of: view.lead.mine ? null : view.lead.membershipId,
      rows: [...dirty].map((id) => ({ membershipId: id, ...rows[id] })),
    });
    setBusy(false);
    if (!res.ok) {
      toast(res.error, 'bad');
      return false;
    }
    setDirty(new Set());
    setUndo(null);
    if (res.data.clashes.length) toast(`Saved. Check possible double entry: ${res.data.clashes.map((c) => `${c.name} (${c.days.join('; ')})`).join(' · ')}`, 'bad');
    else if (res.data.skipped.length) toast(`Saved ${res.data.saved}. Not changed: ${res.data.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}.`, 'bad');
    else if (!quiet) toast(`Saved ${res.data.saved} ${res.data.saved === 1 ? 'timesheet' : 'timesheets'}.`);
    router.refresh();
    return true;
  }

  const submittable = view.workers.filter((w) => w.editable && (picked.size ? picked.has(w.membershipId) : true) && total(rows[w.membershipId].hours) + total(w.own) + total(w.others.flatMap((o) => o.hours)) > 0);
  /** Days on which this worker's hours were also entered by someone else (possible double entry). */
  const clashDays = (w: CrewWorker) => view.days.filter((_, d) => rows[w.membershipId].hours[d] > 0 && elsewhere(w, d) > 0);
  const clashing = view.workers.filter((w) => clashDays(w).length > 0);
  const submitClashes = submittable.filter((w) => clashDays(w).length > 0 || w.others.some((o) => o.hours.some((h, d) => h > 0 && w.own[d] > 0)));

  /** What the approver will see for each week being submitted: ready, or what to look at first. */
  const reviewOf = (w: CrewWorker) => {
    const r = rows[w.membershipId];
    const t = totalsOf(w);
    const project = view.options.projects.find((p) => p.id === r.projectId);
    const crewHours = total(r.hours);
    const bad: string[] = [];
    const warn: string[] = [];
    if (crewHours > 0 && !r.projectId) bad.push('Choose a project');
    if (crewHours > 0 && r.projectId && !r.costCodeId && view.rules.requireCostCode) bad.push('Choose a cost code');
    if (clashDays(w).length) warn.push('Possible double entry');
    const longDays = view.days.filter((_, d) => r.hours[d] + elsewhere(w, d) > view.rules.noteOverHours).length;
    if (longDays && !note.trim()) warn.push(`${longDays} long ${longDays === 1 ? 'day' : 'days'}: add a note`);
    return { w, t, project: project ? `${project.code} ${project.name}` : '—', bad, warn };
  };
  // Rows to fix first, then rows to look at, then the ready ones.
  const review = submitOpen ? submittable.map(reviewOf).sort((a, b) => (b.bad.length ? 2 : b.warn.length ? 1 : 0) - (a.bad.length ? 2 : a.warn.length ? 1 : 0)) : [];
  const reviewSum = review.reduce((s, x) => ({ hours: s.hours + x.t.total, ot: s.ot + x.t.overtime, attention: s.attention + (x.bad.length || x.warn.length ? 1 : 0) }), { hours: 0, ot: 0, attention: 0 });

  async function submit() {
    setSubmitOpen(false);
    if (!(await save(true))) return;
    setBusy(true);
    const res = await submitCrewAction({
      weekStart: view.weekStart,
      of: view.lead.mine ? null : view.lead.membershipId,
      membershipIds: submittable.map((w) => w.membershipId),
      note: note.trim() || null,
      splitOk,
    });
    setSplitOk(false);
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    setResult(res.data);
    setPicked(new Set());
    toast(`${res.data.submitted.length} submitted${res.data.failed.length ? `, ${res.data.failed.length} need a fix` : ''}.`, res.data.failed.length ? 'bad' : undefined);
    router.refresh();
  }

  async function addWorker() {
    setBusy(true);
    const res = await addWorkerAction({ ...worker, of: ofId, confirmNew });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    setAdding(false);
    setWorker(blank);
    setConfirmNew(false);
    toast(res.data.noLogin ? `${worker.name} added to the crew. You enter their hours here.` : `${worker.name} added. They can also sign in with ${worker.email}.`);
    router.refresh();
  }

  /** Puts a worker another supervisor already has on this sheet too. */
  async function share(m: WorkerMatch) {
    setBusy(true);
    const res = await linkWorkerAction({ membershipId: m.membershipId, of: ofId });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    setAdding(false);
    setWorker(blank);
    toast(`${m.name} is now on your sheet too${m.lead ? ` (still in ${m.lead}’s crew)` : ''}. Days you both fill in are highlighted.`);
    router.refresh();
  }

  async function unshare(w: CrewWorker) {
    setBusy(true);
    const res = await unlinkWorkerAction({ membershipId: w.membershipId, of: ofId });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast(`${w.name} taken off your sheet. Hours already entered stay on their timesheet.`);
    router.refresh();
  }

  async function giveLogin() {
    if (!login) return;
    setBusy(true);
    const res = await giveLoginAction({ membershipId: login.id, email: login.email });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast(`${login.name} can now sign in with ${login.email}.`);
    setLogin(null);
    router.refresh();
  }

  /** Enter moves down to the same day of the next worker, like a spreadsheet. */
  function nextCell(e: React.KeyboardEvent<HTMLInputElement>, i: number, d: number) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const down = document.querySelector<HTMLInputElement>(`[data-cell="${i + (e.shiftKey ? -1 : 1)}-${d}"]`);
    down?.focus();
    down?.select();
  }

  const crew = view.workers.map((w) => ({ w, t: totalsOf(w) }));
  const sum = crew.reduce((s, x) => ({ hours: s.hours + x.t.total, ot: s.ot + x.t.overtime }), { hours: 0, ot: 0 });
  const allPicked = editable.length > 0 && editable.every((w) => picked.has(w.membershipId));
  const togglePick = (id: string) => setPicked((p) => (p.has(id) ? new Set([...p].filter((x) => x !== id)) : new Set([...p, id])));

  return (
    <>
      <TopBar crumbs={['Timesheet', 'Team', 'Crew timesheets']}>
        <Link className="o-btn small" href={`?week=${view.prevWeek}${of}`}>
          Previous
        </Link>
        <span className="o-btn small" style={{ cursor: 'default' }}>
          <strong>
            Week {view.weekNumber}, {view.rangeLabel}
          </strong>
        </span>
        <Link className="o-btn small" href={`?week=${view.nextWeek}${of}`}>
          Next
        </Link>
      </TopBar>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>Crew timesheets</h1>
            <p>
              {view.canEdit
                ? `Enter the week for everyone in ${view.lead.mine ? 'your' : `${view.lead.name}’s`} crew. Totals and overtime are worked out as you type; Enter moves down to the next worker.`
                : `${view.lead.name}’s crew, view only.`}
            </p>
          </div>
          <div className="o-row">
            {view.canAdd && <Button onClick={() => setAdding(true)}>Add worker</Button>}
            {view.canEdit && (
              <Button onClick={() => setImporting(true)} disabled={importing}>
                Upload Excel
              </Button>
            )}
            {view.canEdit && (
              <>
                <Button disabled={busy || !dirty.size} onClick={() => void save()}>
                  {dirty.size ? `Save (${dirty.size})` : 'Saved'}
                </Button>
                <Button variant="primary" disabled={busy || submittable.length === 0} onClick={() => setSubmitOpen(true)}>
                  Submit {picked.size ? 'selected' : 'all'} ({submittable.length})
                </Button>
              </>
            )}
          </div>
        </div>

        {(view.leads.length > 0 || view.isAdmin) && (
          <div className="o-panel o-row" style={{ flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
            {view.leads.length > 0 && (
              <label className="o-row" style={{ gap: 8 }}>
                <span className="muted">Crew of</span>
                <select
                  className="o-select"
                  style={{ width: 'auto' }}
                  value={view.lead.membershipId}
                  onChange={(e) => router.push(`?week=${view.weekStart}&of=${e.target.value}`)}
                  aria-label="Crew of"
                >
                  {!view.leads.some((l) => l.membershipId === view.lead.membershipId) && <option value={view.lead.membershipId}>{view.lead.name}</option>}
                  {view.leads.map((l) => (
                    <option key={l.membershipId} value={l.membershipId}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {view.isAdmin && (
              <Toggle
                checked={view.supervisorsAddWorkers}
                label="Supervisors can add new workers to their crew"
                onChange={(on) =>
                  void setCrewSettingsAction({ supervisorsAddWorkers: on }).then((r) => {
                    if (!r.ok) return toast(r.error, 'bad');
                    toast(on ? 'Supervisors can now add workers to their crew.' : 'Only company admins add new workers now.');
                    router.refresh();
                  })
                }
              />
            )}
          </div>
        )}

        {importing && view.canEdit && (
          <CrewImport
            view={view}
            rows={rows}
            onApply={applyImport}
            onClose={() => setImporting(false)}
            onError={(m) => toast(m, 'bad')}
          />
        )}

        {undo && dirty.size > 0 && (
          <div className="o-banner info ts-crew-undo" role="status">
            <span>
              <strong>{undo.ids.length} {undo.ids.length === 1 ? 'worker' : 'workers'}</strong> filled from {undo.file}. Not saved yet: check the hours, then Save.
            </span>
            <span className="o-row">
              <Button size="small" onClick={undoImport}>
                Undo upload
              </Button>
              <Button size="small" variant="primary" disabled={busy} onClick={() => void save()}>
                Save now
              </Button>
            </span>
          </div>
        )}

        {clashing.length > 0 && (
          <div className="o-banner bad">
            <strong>Possible double entry:</strong>{' '}
            {clashing.map((w) => `${w.name} (${clashDays(w).map((d) => `${d.name.slice(0, 3)} ${d.label}`).join(', ')})`).join('; ')}. Someone else also entered hours on these days. Agree with
            them who keeps the hours and clear the other, or confirm split days when you submit.
          </div>
        )}

        {result && (
          <section className="o-panel flush" aria-label="Submission result">
            <div className="o-imp-bar">
              <div>
                <strong>
                  {result.submitted.length} submitted{result.failed.length ? `, ${result.failed.length} need a fix` : ''}
                </strong>
                <div className="faint">Each week now waits with the approver shown. Weeks that need a fix stay on your sheet.</div>
              </div>
              <Button size="small" onClick={() => setResult(null)}>
                Close
              </Button>
            </div>
            <div className="o-scroll">
              <table className="ts-sub-table">
                <thead>
                  <tr>
                    <th scope="col">Worker</th>
                    <th scope="col">Result</th>
                    <th scope="col">Next step</th>
                  </tr>
                </thead>
                <tbody>
                  {result.submitted.map((x) => (
                    <tr key={`s-${x.name}`}>
                      <td>
                        <strong>{x.name}</strong>
                      </td>
                      <td>
                        <span className="ok">✓ Submitted</span>
                      </td>
                      <td>{x.next}</td>
                    </tr>
                  ))}
                  {result.failed.map((x) => (
                    <tr key={`f-${x.name}`}>
                      <td>
                        <strong>{x.name}</strong>
                      </td>
                      <td>
                        <span className="bad">Needs a fix</span>
                      </td>
                      <td className="bad">{x.problems.join(' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {view.workers.length === 0 ? (
          <EmptyState title="Nobody is in this crew yet.">
            <p className="muted" style={{ margin: 0 }}>
              Workers whose supervisor is {view.lead.mine ? 'you' : view.lead.name} appear here.{' '}
              {view.canAdd
                ? 'Use Add worker to add someone, or Upload Excel: workers named in your sheet can be added to the crew from there.'
                : 'Your company admin sets each person’s supervisor in Users.'}
            </p>
          </EmptyState>
        ) : (
          <>
            {view.options.projects.length === 0 && <NoProjects admin={view.isAdmin} />}
            {view.canEdit && editable.length > 0 && (
              <div className="o-panel o-row ts-crew-tools">
                <span className="muted">{picked.size ? `${picked.size} selected:` : 'Everyone:'}</span>
                <Button size="small" onClick={fillStandard}>
                  Fill standard hours
                </Button>
                <select className="o-select" value={bulkProject} onChange={(e) => (setBulkProject(e.target.value), setBulkCost(''))} aria-label="Project for the crew">
                  <option value="">Project…</option>
                  {view.options.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} {p.name}
                    </option>
                  ))}
                </select>
                <select className="o-select" value={bulkCost} onChange={(e) => setBulkCost(e.target.value)} aria-label="Cost code for the crew">
                  <option value="">Cost code…</option>
                  {costFor(bulkProject || null).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} {c.name}
                    </option>
                  ))}
                </select>
                <Button size="small" onClick={applyProject}>
                  Set project
                </Button>
                <Button size="small" onClick={clearHours}>
                  Clear hours
                </Button>
              </div>
            )}

            <div className="o-panel flush">
              <div className="o-scroll">
                <table className="ts-crew-grid">
                  <thead>
                    <tr>
                      {view.canEdit && (
                        <th scope="col" className="pick">
                          <input
                            type="checkbox"
                            aria-label="Select everyone"
                            checked={allPicked}
                            onChange={() => setPicked(allPicked ? new Set() : new Set(editable.map((w) => w.membershipId)))}
                          />
                        </th>
                      )}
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
                      <th scope="col" className="num">
                        OT
                      </th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {crew.map(({ w, t }, i) => {
                      const r = rows[w.membershipId];
                      const own = round2(view.days.reduce((s, _, d) => s + elsewhere(w, d), 0));
                      return (
                        <tr key={w.membershipId} className={dirty.has(w.membershipId) ? 'dirty' : ''}>
                          {view.canEdit && (
                            <td className="pick">
                              <input type="checkbox" aria-label={`Select ${w.name}`} disabled={!w.editable} checked={picked.has(w.membershipId)} onChange={() => togglePick(w.membershipId)} />
                            </td>
                          )}
                          <td className="who">
                            <strong>{w.name}</strong>
                            <span className="muted">
                              {[w.title, w.noLogin ? 'No login' : null, w.linked ? `shared, ${w.homeLead ? `${w.homeLead}’s crew` : 'another crew'}` : null].filter(Boolean).join(' · ')}
                              {w.linked && view.canEdit && (
                                <>
                                  {' · '}
                                  <button type="button" className="o-link" disabled={busy} onClick={() => void unshare(w)} title={`Take ${w.name} off this sheet`}>
                                    Remove
                                  </button>
                                </>
                              )}
                              {w.editable && total(r.hours) > 0 && (
                                <>
                                  {' · '}
                                  <button type="button" className="o-link danger" disabled={busy} onClick={() => setClearing(w)} title={`Delete ${w.name}’s hours for this week`}>
                                    Clear
                                  </button>
                                </>
                              )}
                              {view.hrEnabled && view.canEdit && (
                                <>
                                  {' · '}
                                  <Link className="o-link" href={`/hr/leave?for=${w.membershipId}#team-leave`} title={`Ask leave for ${w.name} in HR`}>
                                    Leave
                                  </Link>
                                </>
                              )}
                              {w.noLogin && view.isAdmin && (
                                <>
                                  {' · '}
                                  <button type="button" className="o-link" onClick={() => setLogin({ id: w.membershipId, name: w.name, email: '' })}>
                                    Give login
                                  </button>
                                </>
                              )}
                            </span>
                          </td>
                          <td className="proj">
                            <select
                              className="o-select"
                              disabled={!w.editable}
                              value={r.projectId ?? ''}
                              onChange={(e) => change([w.membershipId], (x) => ({ ...x, projectId: e.target.value || null, costCodeId: null }))}
                              aria-label={`Project for ${w.name}`}
                            >
                              <option value="">Project…</option>
                              {view.options.projects.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.code} {p.name}
                                </option>
                              ))}
                            </select>
                            <select
                              className="o-select"
                              disabled={!w.editable}
                              value={r.costCodeId ?? ''}
                              onChange={(e) => change([w.membershipId], (x) => ({ ...x, costCodeId: e.target.value || null }))}
                              aria-label={`Cost code for ${w.name}`}
                            >
                              <option value="">{view.rules.requireCostCode ? 'Cost code…' : 'Cost code (optional)'}</option>
                              {costFor(r.projectId).map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.code} {c.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          {view.days.map((d, di) => {
                            const h = r.hours[di];
                            const away = elsewhere(w, di);
                            const dayTotal = h + away;
                            const hint = dayHint(w, di, d.weeklyOff);
                            const long = dayTotal > view.rules.stdDayHours;
                            const clash = h > 0 && away > 0;
                            return (
                              <td key={d.date} className={`day${restDay(w, di, d.weeklyOff) ? ' off' : ''}`} title={away > 0 ? `Also entered: ${whoElse(w, di)}` : undefined}>
                                <input
                                  className={`o-input${clash ? ' clash' : long ? ' long' : ''}`}
                                  inputMode="decimal"
                                  data-cell={`${i}-${di}`}
                                  disabled={!w.editable}
                                  value={fmt(h)}
                                  placeholder="0"
                                  aria-label={`${w.name}, ${d.name} ${d.label}`}
                                  onChange={(e) => setHour(w.membershipId, di, e.target.value)}
                                  onFocus={(e) => e.target.select()}
                                  onKeyDown={(e) => nextCell(e, i, di)}
                                />
                                {(hint || away > 0) && (
                                  <span className={`hint${clash ? ' bad' : ''}`}>
                                    {clash ? `Also ${whoElse(w, di)}` : hint}
                                    {!clash && away > 0 ? `${hint ? ' · ' : ''}+${fmt(away)} by others` : ''}
                                  </span>
                                )}
                              </td>
                            );
                          })}
                          <td className="num">
                            <strong>{t.total.toFixed(1)}</strong>
                            {own > 0 && <span className="hint">incl. {fmt(own)} by others</span>}
                          </td>
                          <td className="num">{t.overtime ? <strong className="hivis">{t.overtime.toFixed(1)}</strong> : <span className="muted">0.0</span>}</td>
                          <td>
                            <StatusChip status={w.status} />
                            {w.enteredBy && <span className="hint">by {w.enteredBy}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      {view.canEdit && <td />}
                      <td colSpan={2}>
                        <strong>
                          Crew total, {view.workers.length} {view.workers.length === 1 ? 'worker' : 'workers'}
                        </strong>
                      </td>
                      {view.days.map((d, di) => (
                        <td key={d.date} className="num">
                          {fmt(round2(crew.reduce((s, x) => s + rows[x.w.membershipId].hours[di] + elsewhere(x.w, di), 0)))}
                        </td>
                      ))}
                      <td className="num">
                        <strong>{round2(sum.hours).toFixed(1)}</strong>
                      </td>
                      <td className="num">
                        <strong className={sum.ot ? 'hivis' : ''}>{round2(sum.ot).toFixed(1)}</strong>
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
            <p className="muted" style={{ fontSize: 12, margin: 0 }}>
              Overtime counts by {view.rules.overtimeMode === 'day' ? `each day above ${view.rules.stdDayHours} h` : `the week above ${view.rules.stdWeekHours} h`}, plus hours on holidays and days off.
              Days above {view.rules.stdDayHours} h are marked. Submitting counts as your approval; weeks with high overtime still go to the project manager if your company’s workflow says so.
            </p>
          </>
        )}
      </div>

      <ConfirmDialog
        open={submitOpen}
        wide
        title={`Submit ${submittable.length} ${submittable.length === 1 ? 'timesheet' : 'timesheets'} for approval`}
        confirmLabel={`Approve and submit ${submittable.length}`}
        confirmDisabled={busy}
        onConfirm={() => void submit()}
        onCancel={() => setSubmitOpen(false)}
      >
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          Week {view.weekNumber}, {view.rangeLabel}. Check each worker before you submit: submitting gives your approval as supervisor.
        </p>
        <div className="ts-sub-sum">
          <div>
            <b>{submittable.length}</b>
            <span>{submittable.length === 1 ? 'Worker' : 'Workers'}</span>
          </div>
          <div>
            <b>{round2(reviewSum.hours).toFixed(1)}</b>
            <span>Total hours</span>
          </div>
          <div className={reviewSum.ot ? 'hivis' : ''}>
            <b>{round2(reviewSum.ot).toFixed(1)}</b>
            <span>Overtime hours</span>
          </div>
          <div>
            <b style={{ color: reviewSum.attention ? 'var(--bad)' : 'var(--ok-dark)' }}>{reviewSum.attention}</b>
            <span>Need a look</span>
          </div>
        </div>
        <div className="ts-sub-wrap">
          <table className="ts-sub-table">
            <thead>
              <tr>
                <th scope="col">Worker</th>
                <th scope="col">Project</th>
                <th scope="col" className="num">
                  Hours
                </th>
                <th scope="col" className="num">
                  OT
                </th>
                <th scope="col">Check</th>
              </tr>
            </thead>
            <tbody>
              {review.map((x) => (
                <tr key={x.w.membershipId}>
                  <td>
                    <strong>{x.w.name}</strong>
                    {x.w.title && <div className="muted" style={{ fontSize: 11 }}>{x.w.title}</div>}
                  </td>
                  <td>{x.project}</td>
                  <td className="num">{x.t.total.toFixed(1)}</td>
                  <td className="num">{x.t.overtime ? <strong className="hivis">{x.t.overtime.toFixed(1)}</strong> : '0.0'}</td>
                  <td>{x.bad.length ? <span className="bad">{x.bad.join(' · ')}</span> : x.warn.length ? <span className="warn">{x.warn.join(' · ')}</span> : <span className="ok">✓ Ready</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="ts-sub-route" aria-label="Approval route">
          <span className="muted">Approval route:</span>
          <span className="step done">Hours entered</span>→<span className="step done">Supervisor ({view.lead.mine ? 'you' : view.lead.name}), by submitting</span>→
          <span className="step">Next approver per your company’s workflow</span>
        </div>
        <div style={{ marginTop: 12 }}>
          <Field label="Note for the approver (optional)" help={`Also used where a day is over ${view.rules.noteOverHours} h and the week has no note yet.`}>
            <textarea className="o-textarea" rows={2} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Shutdown work at the plant" />
          </Field>
        </div>
        {submitClashes.length > 0 && (
          <div className="o-banner bad" style={{ marginTop: 10 }}>
            <p style={{ margin: '0 0 6px' }}>
              <strong>Possible double entry</strong> for {submitClashes.map((w) => w.name).join(', ')}: someone else entered hours on the same days. These weeks are not
              submitted unless you confirm.
            </p>
            <label className="o-row" style={{ gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={splitOk} onChange={(e) => setSplitOk(e.target.checked)} />
              These are split days: they really worked for both, not double entry
            </label>
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!clearing}
        title={`Clear ${clearing?.name ?? ''}’s hours?`}
        confirmLabel="Clear hours"
        variant="danger"
        onConfirm={() => clearing && clearWorker(clearing)}
        onCancel={() => setClearing(null)}
      >
        <p style={{ margin: 0 }}>
          All hours you entered for {clearing?.name} this week are removed from the sheet. They are deleted from the timesheet when you Save. Hours other supervisors or the worker entered stay.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={adding}
        title="Add a worker to the crew"
        confirmLabel="Add as new worker"
        confirmDisabled={busy || worker.name.trim().length < 2 || (sameName && !confirmNew)}
        onConfirm={() => void addWorker()}
        onCancel={() => setAdding(false)}
      >
        <div style={{ display: 'grid', gap: 10 }}>
          <Field label="Full name">
            <input className="o-input" value={worker.name} maxLength={120} onChange={(e) => (setWorker({ ...worker, name: e.target.value }), setConfirmNew(false))} autoFocus />
          </Field>
          {matches.length > 0 && (
            <div className="ts-crew-matches">
              <p className="muted" style={{ margin: '0 0 6px', fontSize: 12 }}>
                Already in the company. Use the same person so their hours are never entered twice:
              </p>
              {matches.map((m) => (
                <div key={m.membershipId} className="o-row" style={{ justifyContent: 'space-between', gap: 8 }}>
                  <span>
                    <strong>{m.name}</strong>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {' '}
                      {[m.title, m.lead ? `${m.lead}’s crew` : null, m.noLogin ? 'no login' : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {m.onSheet ? (
                    <span className="muted" style={{ fontSize: 12 }}>
                      On this sheet
                    </span>
                  ) : (
                    <Button size="small" disabled={busy} onClick={() => void share(m)}>
                      Add to my sheet
                    </Button>
                  )}
                </div>
              ))}
              {sameName && (
                <label className="o-row" style={{ gap: 6, fontSize: 12, marginTop: 6 }}>
                  <input type="checkbox" checked={confirmNew} onChange={(e) => setConfirmNew(e.target.checked)} />
                  {worker.name.trim()} here is a different person with the same name: add them as new
                </label>
              )}
            </div>
          )}
          <Field label="Trade or title (optional)">
            <input className="o-input" value={worker.title} maxLength={80} placeholder="e.g. Welder" onChange={(e) => setWorker({ ...worker, title: e.target.value })} />
          </Field>
          <div className="o-row" style={{ gap: 10 }}>
            <Field label="Employee code (optional)">
              <input className="o-input" value={worker.employeeCode} maxLength={40} onChange={(e) => setWorker({ ...worker, employeeCode: e.target.value })} />
            </Field>
            <Field label="Phone (optional)">
              <input className="o-input" value={worker.phone} maxLength={30} inputMode="tel" onChange={(e) => setWorker({ ...worker, phone: e.target.value })} />
            </Field>
          </div>
          <Field label="Employment">
            <select className="o-select" value={worker.employmentType} onChange={(e) => setWorker({ ...worker, employmentType: e.target.value as typeof worker.employmentType })}>
              <option value="permanent">Permanent</option>
              <option value="contract">Contract</option>
              <option value="trainee">Trainee</option>
              <option value="intern">Intern</option>
            </select>
          </Field>
          <Field label="Email (optional)" help="Leave empty for workers who don’t use the app: you enter their hours. With an email they can also sign in and see their own timesheets.">
            <input className="o-input" type="email" value={worker.email} maxLength={200} onChange={(e) => setWorker({ ...worker, email: e.target.value })} />
          </Field>
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            They join {view.lead.mine ? 'your' : `${view.lead.name}’s`} crew with the Timesheet portal{view.hrEnabled ? ' and an HR record (attendance and leave)' : ''}. A worker without a login uses one crew place on your company’s plan (less than a seat).
          </p>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!login}
        title={`Give ${login?.name ?? ''} a login`}
        confirmLabel="Give login"
        confirmDisabled={busy || !login?.email.includes('@')}
        onConfirm={() => void giveLogin()}
        onCancel={() => setLogin(null)}
      >
        <Field label="Their email" help="They sign in with this email and see their own timesheets. Their history stays the same.">
          <input className="o-input" type="email" value={login?.email ?? ''} onChange={(e) => login && setLogin({ ...login, email: e.target.value })} />
        </Field>
      </ConfirmDialog>
    </>
  );
}
