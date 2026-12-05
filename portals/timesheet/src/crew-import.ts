// Crew timesheets from a spreadsheet: pure reading and checking, no database and no React.
// Two layouts are understood, whatever the column order:
//   1. Week grid: one row per worker, a column per day (Mon … Sun, or the dates of the week).
//   2. Daily log: one row per worker per day, with a Date column and an Hours column.
// Workers are matched by employee code, then by name. Projects and cost codes by code or name.

export const MAX_CREW_IMPORT_ROWS = 2000;

export interface CrewImportWorker {
  membershipId: string;
  name: string;
  code: string | null;
  editable: boolean;
}
export interface CrewImportContext {
  /** The seven dates of the week, YYYY-MM-DD, in order. */
  dates: string[];
  workers: CrewImportWorker[];
  projects: { id: string; code: string; name: string }[];
  costCodes: {
    id: string;
    projectId: string | null;
    code: string;
    name: string;
  }[];
  stepHours: number;
  requireCostCode: boolean;
}

/** One row being reviewed. Text fields stay as typed so the person can fix them in place. */
export interface CrewDraft {
  id: number;
  /** Row number in the file (1 = header), or null for a row added by hand. */
  line: number | null;
  /** The name or code as written in the file, kept to explain a failed match. */
  source: string;
  /** Name and employee code as written in the file (used to add a worker who is not in the crew yet). */
  fileName: string;
  fileCode: string;
  membershipId: string;
  projectId: string;
  costCodeId: string;
  hours: string[];
}

export interface CrewDraftCheck {
  errors: string[];
  warnings: string[];
  total: number;
}

export interface CrewSheetRead {
  layout: 'week' | 'daily';
  drafts: CrewDraft[];
  /** Problems with the file as a whole (no worker column, no day columns, too many rows). */
  problems: string[];
  /** Rows that were skipped and why (dates outside this week, empty rows). */
  notes: string[];
}

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export const norm = (v: unknown) =>
  (v === null || v === undefined ? '' : String(v))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const text = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v).trim());
const pad = (n: number) => String(n).padStart(2, '0');

/** A cell as a date (YYYY-MM-DD), from a Date, an Excel serial number or common text forms. */
export function cellDate(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return cellDate(d);
  }
  const s = text(v);
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return `${y}-${pad(+m[2])}-${pad(+m[1])}`; // day first, as written in India and Europe
  }
  m = s.match(/^(\d{1,2})[\s-]([a-z]{3})[a-z]*[\s-](\d{2,4})$/i);
  if (m) {
    const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase());
    if (mon >= 0) return `${m[3].length === 2 ? 2000 + +m[3] : m[3]}-${pad(mon + 1)}-${pad(+m[1])}`;
  }
  return null;
}

/** A cell as hours: 8, "8.5", "8,5", "8:30", or an Excel time. Empty is 0; null when unreadable. */
export function cellHours(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return 0;
  if (v instanceof Date) return v.getUTCHours() + v.getUTCMinutes() / 60;
  if (typeof v === 'number') return Number.isFinite(v) ? (v > 0 && v < 1 ? v * 24 : v) : null; // Excel time as a fraction of a day
  const s = String(v)
    .trim()
    .toLowerCase()
    .replace(/\s*(h|hrs?|hours?)$/, '');
  if (!s || s === '-') return 0;
  const t = s.match(/^(\d{1,2}):(\d{2})$/);
  if (t) return +t[1] + +t[2] / 60;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Which of the seven days a header names (by weekday or by date), or -1. */
function dayColumn(header: unknown, dates: string[]): number {
  const d = cellDate(header);
  if (d) return dates.indexOf(d);
  // A date inside the header, e.g. "Mon 2026-11-30" (our own template) or "Mon 30/11/2026".
  const inside = String(header ?? '').match(/\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/)?.[0];
  const dated = inside ? cellDate(inside) : null;
  if (dated) return dates.indexOf(dated);
  const h = norm(header);
  const first = h.split(' ')[0]?.slice(0, 3);
  const dow = DAY_NAMES.indexOf(first ?? '');
  if (dow < 0) return -1;
  // A header like "Mon 01" or "Monday 1/12" can carry the day of the month too.
  const dom = h.match(/\b(\d{1,2})\b/)?.[1];
  return dates.findIndex((x) => new Date(`${x}T00:00:00Z`).getUTCDay() === dow && (!dom || +x.slice(8) === +dom));
}

const COLS = {
  code: /^(emp(loyee)?\s*(code|no|number|id)|staff\s*(code|no|id)|code|id|token\s*no)$/,
  name: /^(worker|name|employee|employee\s*name|worker\s*name|staff|staff\s*name|full\s*name|person)$/,
  project: /^(project|project\s*code|project\s*name|job|job\s*no|site)$/,
  cost: /^(cost\s*code|cost\s*centre|cost\s*center|activity|task|cost)$/,
  date: /^(date|work\s*date|day|attendance\s*date)$/,
  hours: /^(hours|hrs|total\s*hours|worked\s*hours|working\s*hours|hours\s*worked)$/,
};

/** Finds the header row (the first of the top ten rows with a worker or code column). */
function findHeader(sheet: unknown[][]) {
  for (let r = 0; r < Math.min(10, sheet.length); r++) {
    const names = (sheet[r] ?? []).map(norm);
    if (names.some((n) => COLS.name.test(n) || COLS.code.test(n))) return r;
  }
  return -1;
}

let seq = 1;
export const blankDraft = (): CrewDraft => ({
  id: seq++,
  line: null,
  source: '',
  fileName: '',
  fileCode: '',
  membershipId: '',
  projectId: '',
  costCodeId: '',
  hours: Array(7).fill(''),
});

/** Matches a worker by code first, then by name (exact, then ignoring middle names and initials). */
export function matchWorker(code: string, name: string, ctx: CrewImportContext): string {
  const c = norm(code);
  if (c) {
    const byCode = ctx.workers.find((w) => w.code && norm(w.code) === c);
    if (byCode) return byCode.membershipId;
  }
  const n = norm(name);
  if (!n) return '';
  const exact = ctx.workers.filter((w) => norm(w.name) === n);
  if (exact.length === 1) return exact[0].membershipId;
  if (exact.length > 1) return '';
  const parts = n.split(' ');
  const loose = ctx.workers.filter((w) => {
    const p = norm(w.name).split(' ');
    return p[0] === parts[0] && p[p.length - 1] === parts[parts.length - 1];
  });
  return loose.length === 1 ? loose[0].membershipId : '';
}

/** Matches a project by its code, "code name", or name. */
export function matchProject(v: string, ctx: CrewImportContext): string {
  const n = norm(v);
  if (!n) return '';
  return ctx.projects.find((p) => norm(p.code) === n || norm(`${p.code} ${p.name}`) === n || norm(p.name) === n)?.id ?? ctx.projects.find((p) => n.startsWith(norm(p.code) + ' '))?.id ?? '';
}

/** Matches a cost code by code or name, preferring one of the project's own codes. */
export function matchCost(v: string, projectId: string, ctx: CrewImportContext): string {
  const n = norm(v);
  if (!n) return '';
  const fits = ctx.costCodes.filter((c) => (norm(c.code) === n || norm(`${c.code} ${c.name}`) === n || norm(c.name) === n) && (!c.projectId || !projectId || c.projectId === projectId));
  return (fits.find((c) => c.projectId === projectId) ?? fits[0])?.id ?? '';
}

const hoursText = (n: number) => (n ? String(Math.round(n * 100) / 100) : '');

/** Reads a sheet (rows of cells, header included) into rows to review. */
export function readCrewSheet(sheet: unknown[][], ctx: CrewImportContext): CrewSheetRead {
  const out: CrewSheetRead = {
    layout: 'week',
    drafts: [],
    problems: [],
    notes: [],
  };
  const h = findHeader(sheet);
  if (h < 0) {
    out.problems.push('No header row found. The first row needs a Worker (or Name) column, or an Employee code column.');
    return out;
  }
  const header = sheet[h] ?? [];
  const names = header.map(norm);
  const col = (re: RegExp) => names.findIndex((n) => re.test(n));
  const c = {
    code: col(COLS.code),
    name: col(COLS.name),
    project: col(COLS.project),
    cost: col(COLS.cost),
    date: col(COLS.date),
    hours: col(COLS.hours),
  };
  const days = header.map((x, i) => (Object.values(c).includes(i) ? -1 : dayColumn(x, ctx.dates)));
  const body = sheet.slice(h + 1);
  if (body.length > MAX_CREW_IMPORT_ROWS) {
    out.problems.push(`The file has ${body.length} rows. Upload at most ${MAX_CREW_IMPORT_ROWS} at a time.`);
    return out;
  }
  const daily = c.date >= 0 && c.hours >= 0;
  if (!daily && !days.some((d) => d >= 0)) {
    out.problems.push('No day columns found. Use a column per day (Mon … Sun, or the dates of this week), or a Date column with an Hours column.');
    return out;
  }
  out.layout = daily ? 'daily' : 'week';
  const cell = (row: unknown[], i: number) => (i >= 0 ? text(row[i]) : '');
  const byKey = new Map<string, CrewDraft>();
  let outside = 0;
  let empty = 0;
  body.forEach((row, i) => {
    const line = h + i + 2;
    const code = cell(row, c.code);
    const name = cell(row, c.name);
    if (!code && !name) {
      if (row.some((x) => text(x))) empty++;
      return;
    }
    const projectRaw = cell(row, c.project);
    const projectId = matchProject(projectRaw, ctx);
    const costRaw = cell(row, c.cost);
    const hours: string[] = Array(7).fill('');
    if (daily) {
      const d = ctx.dates.indexOf(cellDate(row[c.date]) ?? '');
      if (d < 0) return void outside++;
      const n = cellHours(row[c.hours]);
      hours[d] = n === null ? text(row[c.hours]) : hoursText(n);
    } else {
      days.forEach((d, j) => {
        if (d < 0) return;
        const n = cellHours(row[j]);
        hours[d] = n === null ? text(row[j]) : hoursText(n);
      });
    }
    const membershipId = matchWorker(code, name, ctx);
    const draft: CrewDraft = {
      id: seq++,
      line,
      source: [code, name].filter(Boolean).join(' · '),
      fileName: name,
      fileCode: code,
      membershipId,
      projectId,
      costCodeId: matchCost(costRaw, projectId, ctx),
      hours,
    };
    if (projectRaw && !projectId) draft.source += ` · project “${projectRaw}” not found`;
    if (costRaw && !draft.costCodeId) draft.source += ` · cost code “${costRaw}” not found`;
    // A daily log has one row per day: the days of one worker on one project come together.
    const key = daily && membershipId ? `${membershipId}|${projectId}|${draft.costCodeId}` : `row${draft.id}`;
    const prev = byKey.get(key);
    if (prev) {
      prev.hours = prev.hours.map((x, d) => {
        if (!hours[d]) return x;
        const a = cellHours(x) ?? 0;
        const b = cellHours(hours[d]);
        return b === null ? hours[d] : hoursText(a + b);
      });
    } else {
      byKey.set(key, draft);
      out.drafts.push(draft);
    }
  });
  if (outside) out.notes.push(`${outside} ${outside === 1 ? 'row is' : 'rows are'} dated outside this week and ${outside === 1 ? 'was' : 'were'} left out.`);
  if (empty) out.notes.push(`${empty} ${empty === 1 ? 'row has' : 'rows have'} no worker name or code and ${empty === 1 ? 'was' : 'were'} left out.`);
  if (!out.drafts.length && !out.problems.length) out.problems.push('No rows with a worker were found under the header.');
  return out;
}

/** Checks every row: the same rules as the crew sheet (0–24 h a day, a crew worker once, project for hours). */
export function checkDrafts(drafts: CrewDraft[], ctx: CrewImportContext): Map<number, CrewDraftCheck> {
  const seen = new Map<string, number>();
  for (const d of drafts) if (d.membershipId) seen.set(d.membershipId, (seen.get(d.membershipId) ?? 0) + 1);
  const out = new Map<number, CrewDraftCheck>();
  for (const d of drafts) {
    const errors: string[] = [];
    const warnings: string[] = [];
    const w = ctx.workers.find((x) => x.membershipId === d.membershipId);
    if (!d.membershipId) errors.push(d.fileName || d.source ? `Choose the worker: “${d.fileName || d.source.split(' · ')[0]}” is not in this crew yet.` : 'Choose the worker.');
    else if (!w?.editable) errors.push(`${w?.name ?? 'This worker'}’s week is already submitted or approved and can’t be changed here.`);
    if ((seen.get(d.membershipId) ?? 0) > 1) errors.push('This worker is on more than one row. Keep one row per worker (the crew sheet has one project per worker each week).');
    let total = 0;
    d.hours.forEach((x, i) => {
      const n = cellHours(x);
      if (n === null) errors.push(`${dayShort(ctx.dates[i])}: “${x}” is not a number of hours.`);
      else if (n < 0 || n > 24) errors.push(`${dayShort(ctx.dates[i])}: ${x} h is outside 0–24.`);
      else total += n;
    });
    if (total > 0 && !d.projectId) warnings.push('No project: choose one before you submit.');
    if (total > 0 && d.projectId && !d.costCodeId && ctx.requireCostCode) warnings.push('No cost code: your company needs one before submitting.');
    if (d.costCodeId && d.projectId) {
      const cc = ctx.costCodes.find((x) => x.id === d.costCodeId);
      if (cc?.projectId && cc.projectId !== d.projectId) errors.push('The cost code belongs to another project.');
    }
    if (total === 0 && !errors.length) warnings.push('No hours: applying this row clears the worker’s hours for the week.');
    out.set(d.id, { errors, warnings, total: Math.round(total * 100) / 100 });
  }
  return out;
}

/** Hours of a checked row, rounded to the company's step (e.g. quarter hours). */
export function draftHours(d: CrewDraft, stepHours: number): number[] {
  const step = stepHours || 0.25;
  return d.hours.map((x) => {
    const n = cellHours(x) ?? 0;
    return Math.round(Math.round(n / step) * step * 100) / 100;
  });
}

function dayShort(date: string | undefined) {
  if (!date) return 'Day';
  const d = new Date(`${date}T00:00:00Z`);
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]} ${d.getUTCDate()}`;
}
