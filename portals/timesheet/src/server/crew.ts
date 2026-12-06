import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, ilike, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { audit, isNoLogin, noLoginEmail, noLoginWorkosId, type ActionContext, type SessionContext } from '@orbit/core';
import { assertCanAddPerson } from '@orbit/core/next';
import { startWorkflow } from '@orbit/core/workflow';
import { companyPortals, hrEmployees, memberPortals, memberships, timesheetEntries, timesheets, tsCrewEntries, tsCrewLinks, tsCrewSettings, users, type Tx } from '@orbit/db';
import {
  addDays,
  computeTotals,
  dayLabel,
  dayName,
  dayOfWeek,
  validateSubmit,
  weekDates,
  weekNumber,
  weekRangeLabel,
  weekStartFor,
  type DayPlan,
  type GridRow,
  type OtRates,
  type TsRules,
} from '../calc';
import { messages } from '../messages';
import { decide } from './approvals';
import { otRates, weekPlans } from './roster';
import { approverResolver, boundWorkflow, email, emit, loadSettings, rulesFrom } from './shared';
import { contextFor, loadRows, options, type TimesheetStatus } from './week';

// Crew timesheets: a supervisor enters the week for everyone who reports to them (20, 50 or more
// workers) on one sheet. Each worker's hours go into the worker's own timesheet (row "crew"), so
// totals, overtime, approvals, history, reports and payroll work exactly as if they had entered it
// themselves. Submitting counts as the supervisor's own approval; any further step (a project
// manager when overtime is high) follows the company's approval workflow as usual.

/**
 * The row of a worker's timesheet that one supervisor's crew sheet writes. Each supervisor has their
 * own row, so two supervisors entering the same worker never overwrite each other; days both fill
 * in are shown as possible double entry. Rows the worker adds themselves stay theirs.
 */
export const crewRow = (lead: string) => `crew:${lead}`;
const isCrewRow = (key: string) => key === 'crew' || key.startsWith('crew:');
const leadOfRow = (key: string) => (key.startsWith('crew:') ? key.slice(5) : null);

/** Who a timesheet row belongs to: the supervisor whose crew sheet wrote it, or 'own' for the worker's own rows. */
const sourceOf = (key: string) => (isCrewRow(key) ? (leadOfRow(key) ?? 'crew') : 'own');

/**
 * Possible double entry: days on which two different people entered hours for the same worker
 * (two supervisors on their crew sheets, or a supervisor and the worker). A worker's own rows for
 * several projects on one day are normal and are not counted.
 */
export function doubleEntries(rows: Pick<GridRow, 'key' | 'hours'>[], dates: string[]) {
  const out: { date: string; by: { source: string; hours: number }[] }[] = [];
  for (let d = 0; d < 7; d++) {
    const bySource = new Map<string, number>();
    for (const r of rows) {
      const h = r.hours[d] ?? 0;
      if (h > 0) bySource.set(sourceOf(r.key), (bySource.get(sourceOf(r.key)) ?? 0) + h);
    }
    if (bySource.size >= 2) out.push({ date: dates[d], by: [...bySource].map(([source, hours]) => ({ source, hours })) });
  }
  return out;
}

/** "Mon 7 Dec: Rahul Menon 8 h, Sreeja Das 8 h" for each clash, in words. */
async function clashText(tx: Tx, companyId: string, clashes: ReturnType<typeof doubleEntries>) {
  const names = await namesOf(tx, companyId, clashes.flatMap((c) => c.by.map((b) => b.source)).filter((s) => s !== 'own' && s !== 'crew'));
  const who = (s: string) => (s === 'own' ? 'the worker' : (names.get(s) ?? 'a supervisor'));
  return clashes.map((c) => `${dayName(c.date).slice(0, 3)} ${dayLabel(c.date)}: ${c.by.map((b) => `${who(b.source)} ${b.hours} h`).join(', ')}`);
}
const EDITABLE: TimesheetStatus[] = ['draft', 'returned'];
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Runs `fn` in a savepoint; a missing table (database update not run yet) gives `fallback`. */
async function optional<T>(tx: Tx, fn: (sp: Tx) => Promise<T>, fallback: T): Promise<T> {
  try {
    return await tx.transaction((sp) => fn(sp as Tx));
  } catch (err) {
    const code = (err as { code?: string; cause?: { code?: string } })?.cause?.code ?? (err as { code?: string })?.code;
    if (code === '42P01' || code === '42703') return fallback;
    throw err;
  }
}

// ---------- Who may do what ----------

/** Everyone who may open the crew sheet. Management can look; the others can also enter hours. */
const CREW_ROLES = ['supervisor', 'project_manager', 'company_admin', 'management'] as const;
const canOpen = (ctx: Pick<SessionContext, 'role'>) => (CREW_ROLES as readonly string[]).includes(ctx.role);
const isAdmin = (ctx: Pick<SessionContext, 'role'>) => ctx.role === 'company_admin';
/** Admins and management may open any supervisor's crew; others only their own. */
const seesEveryCrew = (ctx: Pick<SessionContext, 'role'>) => ctx.role === 'company_admin' || ctx.role === 'management';

function assertCanOpen(ctx: SessionContext) {
  if (!canOpen(ctx)) throw new Error('Crew timesheets are for supervisors and managers.');
}

/** The crew shown: the signed-in person's, or (admins and management) the supervisor picked. */
function crewOf(ctx: SessionContext, picked?: string | null) {
  if (picked && picked !== ctx.membershipId) {
    if (!seesEveryCrew(ctx)) throw new Error('You can only open your own crew.');
    return z.uuid().parse(picked);
  }
  return ctx.membershipId;
}

/** May this person change hours on this crew sheet? Management only looks. */
const canEdit = (ctx: SessionContext, crewLead: string) => ctx.role !== 'management' && (crewLead === ctx.membershipId || isAdmin(ctx));

export async function crewSettings(tx: Tx, companyId: string) {
  const [row] = await optional(tx, (sp) => sp.select().from(tsCrewSettings).where(eq(tsCrewSettings.companyId, companyId)), [] as (typeof tsCrewSettings.$inferSelect)[]);
  return { supervisorsAddWorkers: row?.supervisorsAddWorkers ?? true };
}

/** Admins always; supervisors and project managers when the company allows it (on by default). */
async function canAddWorkers(tx: Tx, ctx: SessionContext) {
  if (isAdmin(ctx)) return true;
  if (ctx.role !== 'supervisor' && ctx.role !== 'project_manager') return false;
  return (await crewSettings(tx, ctx.companyId)).supervisorsAddWorkers;
}

/** Does the company use the HR portal (leave and attendance for the crew)? */
async function hasHr(tx: Tx, companyId: string) {
  const rows = await optional(
    tx,
    (sp) => sp.select({ p: companyPortals.portal }).from(companyPortals).where(and(eq(companyPortals.companyId, companyId), eq(companyPortals.portal, 'hr'), eq(companyPortals.enabled, true))),
    [] as { p: string }[],
  );
  return rows.length > 0;
}

// ---------- People ----------

interface CrewPerson {
  membershipId: string;
  name: string;
  title: string | null;
  email: string;
  /** On this sheet as a shared worker (their own supervisor is someone else). */
  linked: boolean;
  /** Their own supervisor's name, for shared workers. */
  homeLead: string | null;
}

/** Names of some people, by membership id. */
async function namesOf(tx: Tx, companyId: string, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await tx
    .select({ id: memberships.id, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.companyId, companyId), inArray(memberships.id, [...new Set(ids)])));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** The crew on `lead`'s sheet: the active people who report to them, and the workers they share with other supervisors. */
async function crewPeople(tx: Tx, companyId: string, lead: string): Promise<CrewPerson[]> {
  const direct = await tx
    .select({ membershipId: memberships.id, name: users.name, title: memberships.title, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.companyId, companyId), eq(memberships.supervisorId, lead), eq(memberships.status, 'active')));
  const shared = await optional(
    tx,
    (sp) =>
      sp
        .select({ membershipId: memberships.id, name: users.name, title: memberships.title, email: users.email, home: memberships.supervisorId })
        .from(tsCrewLinks)
        .innerJoin(memberships, eq(memberships.id, tsCrewLinks.membershipId))
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(tsCrewLinks.companyId, companyId), eq(tsCrewLinks.leadId, lead), eq(memberships.status, 'active'))),
    [] as { membershipId: string; name: string; title: string | null; email: string; home: string | null }[],
  );
  const homes = await namesOf(tx, companyId, shared.map((s) => s.home).filter((x): x is string => !!x));
  const out = new Map<string, CrewPerson>(direct.map((p) => [p.membershipId, { ...p, linked: false, homeLead: null }]));
  for (const s of shared) {
    if (!out.has(s.membershipId) && s.membershipId !== lead) {
      out.set(s.membershipId, { membershipId: s.membershipId, name: s.name, title: s.title, email: s.email, linked: true, homeLead: s.home ? (homes.get(s.home) ?? null) : null });
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** HR employee codes of some people (none when the company has no HR records). */
async function employeeCodes(tx: Tx, companyId: string, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await optional(
    tx,
    (sp) =>
      sp
        .select({ id: hrEmployees.membershipId, code: hrEmployees.employeeCode })
        .from(hrEmployees)
        .where(and(eq(hrEmployees.companyId, companyId), inArray(hrEmployees.membershipId, ids))),
    [] as { id: string; code: string | null }[],
  );
  return new Map(rows.filter((r) => r.code).map((r) => [r.id, r.code as string]));
}

/** People who lead a crew (anyone with someone reporting to them), for the admin's picker. */
async function crewLeads(tx: Tx, companyId: string) {
  const leads = await tx
    .selectDistinct({ id: memberships.supervisorId })
    .from(memberships)
    .where(and(eq(memberships.companyId, companyId), eq(memberships.status, 'active')));
  const ids = leads.map((l) => l.id).filter((x): x is string => !!x);
  if (!ids.length) return [];
  return tx
    .select({ membershipId: memberships.id, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.companyId, companyId), inArray(memberships.id, ids), eq(memberships.status, 'active')))
    .orderBy(asc(users.name));
}

/** Latest revision of each worker's timesheet for the week. */
async function latestSheets(tx: Tx, companyId: string, ids: string[], weekStart: string) {
  if (!ids.length) return new Map<string, typeof timesheets.$inferSelect>();
  const rows = await tx
    .select()
    .from(timesheets)
    .where(and(eq(timesheets.companyId, companyId), inArray(timesheets.membershipId, ids), eq(timesheets.weekStart, weekStart)))
    .orderBy(desc(timesheets.revision));
  const out = new Map<string, typeof timesheets.$inferSelect>();
  for (const r of rows) if (!out.has(r.membershipId)) out.set(r.membershipId, r);
  return out;
}

// ---------- The crew sheet ----------

export interface CrewWorker {
  membershipId: string;
  name: string;
  title: string | null;
  /** Employee code from HR, when the company uses it (matches rows of an uploaded sheet). */
  code: string | null;
  /** Has no login: the supervisor always enters their week. */
  noLogin: boolean;
  timesheetId: string | null;
  status: TimesheetStatus;
  editable: boolean;
  /** Who entered this week on a crew sheet, if anyone. */
  enteredBy: string | null;
  /** The crew row: project, cost code and hours per day. */
  row: { projectId: string | null; costCodeId: string | null; hours: number[] };
  /** Hours on rows the worker added themselves (shown, counted in totals, not edited here). */
  own: number[];
  /** Hours other supervisors entered for this worker on their crew sheets (shown, never edited here). */
  others: { by: string; hours: number[] }[];
  /** A shared worker (their own supervisor is someone else), and that supervisor's name. */
  linked: boolean;
  homeLead: string | null;
  plan: DayPlan[];
}

export interface CrewView {
  weekStart: string;
  weekNumber: number;
  prevWeek: string;
  nextWeek: string;
  rangeLabel: string;
  days: { date: string; name: string; label: string; weeklyOff: boolean }[];
  rules: TsRules;
  otRates: OtRates;
  lead: { membershipId: string; name: string; mine: boolean };
  /** Crews an admin or manager can switch to (empty for supervisors). */
  leads: { membershipId: string; name: string }[];
  canEdit: boolean;
  canAdd: boolean;
  isAdmin: boolean;
  supervisorsAddWorkers: boolean;
  /** The company uses HR: leave for a worker is asked there (link on each row). */
  hrEnabled: boolean;
  workers: CrewWorker[];
  options: Awaited<ReturnType<typeof options>>;
}

export async function getCrew(tx: Tx, ctx: SessionContext, input: { weekStart?: string; of?: string | null }): Promise<CrewView> {
  assertCanOpen(ctx);
  const lead = crewOf(ctx, input.of);
  const rules = rulesFrom(await loadSettings(tx, ctx.companyId));
  const today = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  const weekStart = weekStartFor(input.weekStart ? dateSchema.parse(input.weekStart) : today, rules.weekStart);

  const people = await crewPeople(tx, ctx.companyId, lead);
  const ids = people.map((p) => p.membershipId);
  const codes = await employeeCodes(tx, ctx.companyId, ids);
  const [sheets, plans, opts, rates, settings, leads] = await Promise.all([
    latestSheets(tx, ctx.companyId, ids, weekStart),
    weekPlans(tx, ctx.companyId, ids, weekStart),
    options(tx, ctx),
    otRates(tx, ctx.companyId),
    crewSettings(tx, ctx.companyId),
    seesEveryCrew(ctx) ? crewLeads(tx, ctx.companyId) : Promise.resolve([]),
  ]);
  const sheetIds = [...sheets.values()].map((s) => s.id);
  const entries = sheetIds.length
    ? await tx.select().from(timesheetEntries).where(inArray(timesheetEntries.timesheetId, sheetIds))
    : [];
  const entered = sheetIds.length
    ? await optional(
        tx,
        (sp) =>
          sp
            .select({ timesheetId: tsCrewEntries.timesheetId, name: users.name })
            .from(tsCrewEntries)
            .innerJoin(memberships, eq(memberships.id, tsCrewEntries.enteredBy))
            .innerJoin(users, eq(users.id, memberships.userId))
            .where(inArray(tsCrewEntries.timesheetId, sheetIds)),
        [] as { timesheetId: string; name: string }[],
      )
    : [];
  const enteredBy = new Map(entered.map((e) => [e.timesheetId, e.name]));
  const dates = weekDates(weekStart);
  const editable = canEdit(ctx, lead);
  const mineKey = crewRow(lead);
  const otherLeads = await namesOf(tx, ctx.companyId, entries.map((e) => leadOfRow(e.rowKey)).filter((x): x is string => !!x && x !== lead));

  const workers = people.map<CrewWorker>((p) => {
    const sheet = sheets.get(p.membershipId);
    const mine = sheet ? entries.filter((e) => e.timesheetId === sheet.id) : [];
    const row = { projectId: null as string | null, costCodeId: null as string | null, hours: Array(7).fill(0) as number[] };
    const own = Array(7).fill(0) as number[];
    const others = new Map<string, number[]>();
    for (const e of mine) {
      const d = dates.indexOf(e.workDate);
      if (e.rowKey === mineKey) {
        row.projectId = e.projectId;
        row.costCodeId = e.costCodeId;
        if (d >= 0) row.hours[d] = e.hours;
      } else if (isCrewRow(e.rowKey)) {
        const by = otherLeads.get(leadOfRow(e.rowKey) ?? '') ?? 'Another supervisor';
        const h = others.get(by) ?? (Array(7).fill(0) as number[]);
        if (d >= 0) h[d] += e.hours;
        others.set(by, h);
      } else if (d >= 0) own[d] += e.hours;
    }
    const status = sheet?.status ?? 'draft';
    return {
      membershipId: p.membershipId,
      name: p.name,
      title: p.title,
      code: codes.get(p.membershipId) ?? null,
      noLogin: isNoLogin(p.email),
      timesheetId: sheet?.id ?? null,
      status,
      editable: editable && EDITABLE.includes(status),
      enteredBy: sheet ? (enteredBy.get(sheet.id) ?? null) : null,
      row,
      own,
      others: [...others].map(([by, hours]) => ({ by, hours })).filter((o) => o.hours.some((h) => h > 0)),
      linked: p.linked,
      homeLead: p.homeLead,
      plan: plans.get(p.membershipId) ?? [],
    };
  });

  const leadName = lead === ctx.membershipId ? ctx.name : (leads.find((l) => l.membershipId === lead)?.name ?? 'Supervisor');
  return {
    weekStart,
    weekNumber: weekNumber(weekStart),
    prevWeek: addDays(weekStart, -7),
    nextWeek: addDays(weekStart, 7),
    rangeLabel: weekRangeLabel(weekStart),
    days: dates.map((date) => ({ date, name: dayName(date), label: dayLabel(date).split(' ')[0], weeklyOff: rules.weeklyOff.includes(dayOfWeek(date)) })),
    rules,
    otRates: rates,
    lead: { membershipId: lead, name: leadName, mine: lead === ctx.membershipId },
    leads,
    canEdit: editable,
    canAdd: lead === ctx.membershipId ? await canAddWorkers(tx, ctx) : isAdmin(ctx),
    isAdmin: isAdmin(ctx),
    supervisorsAddWorkers: settings.supervisorsAddWorkers,
    hrEnabled: await hasHr(tx, ctx.companyId),
    workers,
    options: opts,
  };
}

/** The crew members this person may enter hours for, checked on every save and submit. */
async function editableCrew(tx: Tx, ctx: SessionContext, of: string | null | undefined) {
  assertCanOpen(ctx);
  const lead = crewOf(ctx, of);
  if (!canEdit(ctx, lead)) throw new Error('You can look at this crew, but not change it.');
  const people = await crewPeople(tx, ctx.companyId, lead);
  return { lead, people: new Map(people.map((p) => [p.membershipId, p])) };
}

const hoursSchema = z.array(z.number().min(0).max(24)).length(7);

export const saveCrewInput = z.object({
  weekStart: dateSchema,
  of: z.uuid().nullable().optional(),
  rows: z
    .array(z.object({ membershipId: z.uuid(), projectId: z.uuid().nullable(), costCodeId: z.uuid().nullable(), hours: hoursSchema }))
    .max(500),
});

/** Records that this timesheet was entered on a crew sheet (kept quietly if the table is not there yet). */
async function markEntered(tx: Tx, ctx: SessionContext, timesheetId: string) {
  await optional(
    tx,
    (sp) =>
      sp
        .insert(tsCrewEntries)
        .values({ timesheetId, companyId: ctx.companyId, enteredBy: ctx.membershipId })
        .onConflictDoUpdate({ target: tsCrewEntries.timesheetId, set: { enteredBy: ctx.membershipId, enteredAt: new Date() } }),
    undefined,
  );
}

/** Saves the crew sheet: each worker's crew row, then their week totals. Approved weeks are skipped. */
export async function saveCrew(tx: Tx, ctx: SessionContext, raw: z.input<typeof saveCrewInput>) {
  const input = saveCrewInput.parse(raw);
  const { lead, people } = await editableCrew(tx, ctx, input.of);
  const key = crewRow(lead);
  const rules = rulesFrom(await loadSettings(tx, ctx.companyId));
  const weekStart = weekStartFor(input.weekStart, rules.weekStart);
  const dates = weekDates(weekStart);
  const ids = input.rows.map((r) => r.membershipId).filter((id) => people.has(id));
  const sheets = await latestSheets(tx, ctx.companyId, ids, weekStart);
  const plans = await weekPlans(tx, ctx.companyId, ids, weekStart);

  let saved = 0;
  const skipped: { name: string; reason: string }[] = [];
  /** Workers someone else also entered on the same days: shown so the supervisors can sort it out. */
  const clashes: { name: string; days: string[] }[] = [];
  for (const r of input.rows) {
    const person = people.get(r.membershipId);
    if (!person) {
      skipped.push({ name: 'Someone', reason: 'no longer in your crew' });
      continue;
    }
    let sheet = sheets.get(r.membershipId);
    const empty = r.hours.every((h) => h === 0) && !r.projectId && !r.costCodeId;
    if (sheet && !EDITABLE.includes(sheet.status)) {
      skipped.push({ name: person.name, reason: 'week already submitted' });
      continue;
    }
    if (!sheet) {
      if (empty) continue; // nothing entered: no timesheet needed
      [sheet] = await tx
        .insert(timesheets)
        .values({ companyId: ctx.companyId, membershipId: r.membershipId, weekStart, createdStage: ctx.companyStage })
        .returning();
    }
    await tx.delete(timesheetEntries).where(and(eq(timesheetEntries.timesheetId, sheet.id), eq(timesheetEntries.rowKey, key)));
    if (!empty) {
      const cells = r.hours.map((h, d) => ({ h, d })).filter(({ h, d }) => h > 0 || d === 0);
      await tx.insert(timesheetEntries).values(
        cells.map(({ h, d }) => ({
          companyId: ctx.companyId,
          timesheetId: sheet.id,
          rowKey: key,
          projectId: r.projectId,
          costCodeId: r.costCodeId,
          workDate: dates[d],
          hours: h,
        })),
      );
    }
    const rows = await loadRows(tx, sheet.id, weekStart);
    const t = computeTotals(rows, rules, plans.get(r.membershipId), weekStart);
    await tx.update(timesheets).set({ totalHours: t.total, overtimeHours: t.overtime, maxDayHours: t.maxDay }).where(eq(timesheets.id, sheet.id));
    await markEntered(tx, ctx, sheet.id);
    const mine = doubleEntries(rows, dates).filter((c) => c.by.some((b) => b.source === lead));
    if (mine.length) clashes.push({ name: person.name, days: await clashText(tx, ctx.companyId, mine) });
    saved++;
  }
  return { saved, skipped, clashes, savedAt: new Date().toISOString() };
}

export const submitCrewInput = z.object({
  weekStart: dateSchema,
  of: z.uuid().nullable().optional(),
  membershipIds: z.array(z.uuid()).min(1).max(500),
  /** Used for weeks that need a note (a long day) and have none. */
  note: z.string().trim().max(2000).nullable().optional(),
  /** The supervisor confirmed that days entered by two people are split days, not double entry. */
  splitOk: z.boolean().default(false),
});

export interface CrewSubmitResult {
  submitted: { name: string; next: string }[];
  failed: { name: string; problems: string[] }[];
}

type EffectLists = { events: unknown[]; timersToCreate: unknown[]; timersToDelete: unknown[]; after: unknown[] };

/** Keeps after-commit effects in step with a savepoint that was rolled back. */
function effectsMark(ctx: ActionContext) {
  const e = ctx.effects as unknown as EffectLists;
  const at = { events: e.events.length, timersToCreate: e.timersToCreate.length, timersToDelete: e.timersToDelete.length, after: e.after.length };
  return () => {
    e.events.length = at.events;
    e.timersToCreate.length = at.timersToCreate;
    e.timersToDelete.length = at.timersToDelete;
    e.after.length = at.after;
  };
}

/**
 * Submits the chosen workers' weeks. Each goes into the approval workflow as the worker's own
 * timesheet; a step that lands on the person submitting (the crew's supervisor) is approved at
 * once ("entered and checked on the crew sheet"), so the week moves on to the next approver, or is
 * approved when there is none. One worker's problem never stops the others.
 */
export async function submitCrew(tx: Tx, ctx: ActionContext, raw: z.input<typeof submitCrewInput>): Promise<CrewSubmitResult> {
  const input = submitCrewInput.parse(raw);
  const { people } = await editableCrew(tx, ctx, input.of);
  const settings = await loadSettings(tx, ctx.companyId);
  const rules = rulesFrom(settings);
  const weekStart = weekStartFor(input.weekStart, rules.weekStart);
  const ids = input.membershipIds.filter((id) => people.has(id));
  const sheets = await latestSheets(tx, ctx.companyId, ids, weekStart);
  const plans = await weekPlans(tx, ctx.companyId, ids, weekStart);
  const def = await boundWorkflow(tx, ctx.companyId);
  const week = weekNumber(weekStart);
  const out: CrewSubmitResult = { submitted: [], failed: [] };

  for (const id of input.membershipIds) {
    const person = people.get(id);
    if (!person) {
      out.failed.push({ name: 'Someone', problems: ['No longer in your crew.'] });
      continue;
    }
    const sheet = sheets.get(id);
    if (!sheet) {
      out.failed.push({ name: person.name, problems: ['No hours entered for this week.'] });
      continue;
    }
    if (!EDITABLE.includes(sheet.status)) {
      out.failed.push({ name: person.name, problems: [messages.lockedWeek] });
      continue;
    }
    const plan = plans.get(id);
    const rows = await loadRows(tx, sheet.id, weekStart);
    const note = sheet.note?.trim() ? sheet.note : (input.note ?? null);
    const issues = validateSubmit(rows, rules, note, weekStart, plan);
    const problems = issues.filter((i) => i.level === 'error').map((e) => e.message);
    // Two people entered hours on the same day: stop, unless the supervisor confirmed split days.
    const clashes = doubleEntries(rows, weekDates(weekStart));
    if (clashes.length && !input.splitOk) {
      problems.push(`Possible double entry. ${(await clashText(tx, ctx.companyId, clashes)).join('; ')}. Clear the hours on one crew sheet, or submit again and tick "split days" if they really worked for both.`);
    }
    if (problems.length) {
      out.failed.push({ name: person.name, problems });
      continue;
    }

    const undo = effectsMark(ctx);
    try {
      const next = await tx.transaction(async (sp) => {
        const t = computeTotals(rows, rules, plan, weekStart);
        await sp
          .update(timesheets)
          .set({ status: 'in_approval', note, submittedAt: new Date(), totalHours: t.total, overtimeHours: t.overtime, maxDayHours: t.maxDay })
          .where(eq(timesheets.id, sheet.id));
        await markEntered(sp as Tx, ctx, sheet.id);
        const started = await startWorkflow(
          sp as Tx,
          { companyId: ctx.companyId, kind: 'timesheet.submit', subjectId: sheet.id, definitionId: def.id, definition: def.definition, context: { ...contextFor({ membershipId: id }, rows, rules, plan, weekStart), enteredBy: ctx.membershipId } },
          approverResolver(sp as Tx, ctx.companyId),
        );
        const mine = started.createdTasks.filter((task) => task.approver.membershipId === ctx.membershipId);
        for (const task of started.createdTasks.filter((x) => !mine.includes(x))) {
          ctx.effects.timersToCreate.push(task);
          await emit(sp as Tx, ctx, 'approval.task_created', {
            taskId: task.id,
            email: email([task.approver.email], 'task_created', {
              approverName: task.approver.name,
              employeeName: person.name,
              week,
              totalHours: t.total,
              overtimeHours: t.overtime,
              dueAt: task.dueAt?.toISOString(),
              path: '/timesheet/approvals',
            }),
          });
        }
        await emit(sp as Tx, ctx, 'timesheet.submitted', { timesheetId: sheet.id });
        let status = 'in_approval';
        for (const task of mine) {
          status = (await decide(sp as Tx, ctx, { taskId: task.id, action: 'approve', comment: `Entered and checked by ${ctx.name} on the crew sheet` })).status;
        }
        if (status === 'approved') return 'Approved';
        const waiting = started.createdTasks.filter((x) => !mine.includes(x)).map((x) => x.approver.name);
        return waiting.length ? `Waiting for ${waiting.join(' and ')}` : 'Sent to the next approver';
      });
      out.submitted.push({ name: person.name, next });
    } catch (err) {
      undo();
      // Our own messages are safe to show; anything else stays in the server log.
      const shown = err instanceof Error && err.constructor === Error && !('code' in err) ? err.message : "Couldn't submit. Try again.";
      if (shown === "Couldn't submit. Try again.") console.error('crew submit failed', err);
      out.failed.push({ name: person.name, problems: [shown] });
    }
  }
  return out;
}

// ---------- Adding workers ----------

export const addWorkerInput = z.object({
  name: z.string().trim().min(2, 'Enter the worker’s full name').max(120),
  title: z.string().trim().max(80).optional().nullable(),
  employeeCode: z.string().trim().max(40).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  /** HR record: permanent or contract (most crew hired for a job are on contract). */
  employmentType: z.enum(['permanent', 'contract', 'trainee', 'intern']).default('permanent'),
  /** Optional: with an email they can also sign in and see their own timesheets. */
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(200)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .pipe(z.email('Enter a valid email, or leave it empty').nullable()),
  /** Admins can add to another supervisor's crew. */
  of: z.uuid().nullable().optional(),
  /** The supervisor confirmed this is a different person from someone with the same name. */
  confirmNew: z.boolean().default(false),
});

/**
 * Adds a worker to a crew: a person in the company who reports to the supervisor. Without an email
 * they have no login (the supervisor enters their week); a company admin can give them one later.
 */
export async function addWorker(tx: Tx, ctx: ActionContext, raw: z.input<typeof addWorkerInput>) {
  const input = addWorkerInput.parse(raw);
  assertCanOpen(ctx);
  const lead = crewOf(ctx, input.of);
  const allowed = lead === ctx.membershipId ? await canAddWorkers(tx, ctx) : isAdmin(ctx);
  if (!allowed) throw new Error('Your company admin adds new workers. Ask them to add this person to your crew.');
  // One person, one record: a worker another supervisor already added is put on this sheet instead.
  if (!input.confirmNew) {
    const same = (await findWorkers(tx, ctx, { q: input.name, of: input.of })).filter((w) => w.name.trim().toLowerCase() === input.name.trim().toLowerCase());
    if (same.length) {
      throw new Error(`${input.name} is already in the company${same[0].lead ? ` (crew of ${same[0].lead})` : ''}. Add them to your sheet from the list, or tick "a different person" if this is someone else.`);
    }
  }
  await assertCanAddPerson(tx, ctx, { role: 'employee', noLogin: !input.email });

  let userId: string;
  if (input.email) {
    // users is identity (no RLS). A placeholder WorkOS id is replaced at first sign-in, matched by email.
    await tx.insert(users).values({ workosUserId: `invited|${input.email}`, email: input.email, name: input.name }).onConflictDoNothing({ target: users.email });
    const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.email, input.email));
    userId = u.id;
  } else {
    const key = randomUUID();
    const [u] = await tx.insert(users).values({ workosUserId: noLoginWorkosId(key), email: noLoginEmail(key), name: input.name }).returning({ id: users.id });
    userId = u.id;
  }
  const [existing] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.userId, userId)));
  if (existing) throw new Error(`${input.email} is already in this company. Ask your company admin to move them to your crew.`);

  const [m] = await tx
    .insert(memberships)
    .values({ companyId: ctx.companyId, userId, role: 'employee', title: input.title || null, supervisorId: lead, status: 'active' })
    .returning({ id: memberships.id });
  // Workers use Timesheet, and HR when the company has it (leave and attendance), until an admin gives them more.
  const hr = await hasHr(tx, ctx.companyId);
  await optional(
    tx,
    (sp) =>
      sp
        .insert(memberPortals)
        .values((hr ? ['timesheet', 'hr'] : ['timesheet']).map((portal) => ({ companyId: ctx.companyId, membershipId: m.id, portal, status: 'active' as const })))
        .onConflictDoNothing(),
    undefined,
  );
  // Every worker gets an HR record from day one: attendance counts from their joining date.
  const joined = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  await optional(
    tx,
    (sp) =>
      sp
        .insert(hrEmployees)
        .values({
          companyId: ctx.companyId,
          membershipId: m.id,
          employeeCode: input.employeeCode || null,
          phone: input.phone || null,
          designation: input.title || null,
          employmentType: input.employmentType,
          joiningDate: joined,
        })
        .onConflictDoNothing(),
    undefined,
  );
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'membership.add',
    entity: 'memberships',
    entityId: m.id,
    data: { summary: [`${input.name} added to the crew of ${lead === ctx.membershipId ? ctx.name : 'another supervisor'}${input.email ? '' : ' (no login)'}`], role: 'employee', crew: true },
    requestId: ctx.requestId,
  });
  return { membershipId: m.id, noLogin: !input.email };
}

export const giveLoginInput = z.object({ membershipId: z.uuid(), email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email')) });

/** Company admin: gives a worker without a login a real email, so they can sign in. */
export async function giveLogin(tx: Tx, ctx: ActionContext, raw: z.input<typeof giveLoginInput>) {
  if (!isAdmin(ctx)) throw new Error('Only a company admin can give someone a login.');
  const input = giveLoginInput.parse(raw);
  const [m] = await tx
    .select({ userId: memberships.userId, email: users.email, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.id, input.membershipId), eq(memberships.companyId, ctx.companyId)));
  if (!m) throw new Error('Worker not found. Reload the page.');
  if (!isNoLogin(m.email)) throw new Error(`${m.name} already has a login.`);
  const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.email, input.email));
  if (taken) throw new Error('That email already belongs to someone in SteelConnect360.');
  // With a login they take a full seat instead of a shared one.
  await assertCanAddPerson(tx, ctx, { role: 'employee', fromNoLogin: true });
  await tx.update(users).set({ email: input.email, workosUserId: `invited|${input.email}` }).where(eq(users.id, m.userId));
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'membership.login',
    entity: 'memberships',
    entityId: input.membershipId,
    data: { summary: [`${m.name} can now sign in with ${input.email}`] },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}

/** Company admin: whether supervisors may add new workers to their crew themselves. */
export async function setCrewSettings(tx: Tx, ctx: ActionContext, raw: { supervisorsAddWorkers: boolean }) {
  if (!isAdmin(ctx)) throw new Error('Only a company admin can change this.');
  const on = z.boolean().parse(raw.supervisorsAddWorkers);
  const done = await optional(
    tx,
    async (sp) => {
      await sp
        .insert(tsCrewSettings)
        .values({ companyId: ctx.companyId, supervisorsAddWorkers: on })
        .onConflictDoUpdate({ target: tsCrewSettings.companyId, set: { supervisorsAddWorkers: on, updatedAt: new Date() } });
      return true;
    },
    false,
  );
  if (!done) throw new Error('This option switches on after the latest database update.');
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'timesheet.crew_settings',
    entity: 'ts_crew_settings',
    entityId: ctx.companyId,
    data: { summary: [on ? 'Supervisors can add new workers to their crew' : 'Only company admins add new workers'] },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}


// ---------- Sharing workers between supervisors ----------

export interface WorkerMatch {
  membershipId: string;
  name: string;
  title: string | null;
  noLogin: boolean;
  /** Their own supervisor. */
  lead: string | null;
  /** Already on this crew sheet. */
  onSheet: boolean;
}

const findInput = z.object({ q: z.string().trim().min(1).max(80), of: z.uuid().nullable().optional() });

/**
 * Workers in the company whose name matches (as the supervisor types in Add worker), so a worker
 * another supervisor already added is shared instead of entered twice. Up to 8, best match first.
 */
export async function findWorkers(tx: Tx, ctx: SessionContext, raw: z.input<typeof findInput>): Promise<WorkerMatch[]> {
  assertCanOpen(ctx);
  const v = findInput.parse(raw);
  const lead = crewOf(ctx, v.of);
  const like = `%${v.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await tx
    .select({ membershipId: memberships.id, name: users.name, title: memberships.title, email: users.email, home: memberships.supervisorId })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.status, 'active'), eq(memberships.role, 'employee'), ilike(users.name, like)))
    .orderBy(asc(users.name))
    .limit(20);
  const onSheet = new Set((await crewPeople(tx, ctx.companyId, lead)).map((p) => p.membershipId));
  const leads = await namesOf(tx, ctx.companyId, rows.map((r) => r.home).filter((x): x is string => !!x));
  const q = v.q.toLowerCase();
  return rows
    .filter((r) => r.membershipId !== lead)
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
    .slice(0, 8)
    .map((r) => ({ membershipId: r.membershipId, name: r.name, title: r.title, noLogin: isNoLogin(r.email), lead: r.home ? (leads.get(r.home) ?? null) : null, onSheet: onSheet.has(r.membershipId) }));
}

const linkInput = z.object({ membershipId: z.uuid(), of: z.uuid().nullable().optional() });

/** Puts a worker on this supervisor's crew sheet too. Their own supervisor stays as it is. */
export async function linkWorker(tx: Tx, ctx: ActionContext, raw: z.input<typeof linkInput>) {
  const v = linkInput.parse(raw);
  const { lead, people } = await editableCrew(tx, ctx, v.of);
  if (people.has(v.membershipId)) return { ok: true as const, already: true };
  const [w] = await tx
    .select({ name: users.name, role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.id, v.membershipId), eq(memberships.companyId, ctx.companyId), eq(memberships.status, 'active')));
  if (!w || w.role !== 'employee') throw new Error('Only workers can be added to a crew sheet.');
  const done = await optional(
    tx,
    async (sp) => {
      await sp.insert(tsCrewLinks).values({ companyId: ctx.companyId, leadId: lead, membershipId: v.membershipId }).onConflictDoNothing();
      return true;
    },
    false,
  );
  if (!done) throw new Error('Sharing workers between supervisors switches on after the latest database update.');
  await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: 'timesheet.crew_link', entity: 'memberships', entityId: v.membershipId, data: { summary: [`${w.name} added to the crew sheet of ${lead === ctx.membershipId ? ctx.name : 'another supervisor'}`] }, requestId: ctx.requestId });
  return { ok: true as const, already: false };
}

/** Takes a shared worker off this crew sheet (hours already entered stay on their timesheet). */
export async function unlinkWorker(tx: Tx, ctx: ActionContext, raw: z.input<typeof linkInput>) {
  const v = linkInput.parse(raw);
  const { lead, people } = await editableCrew(tx, ctx, v.of);
  const p = people.get(v.membershipId);
  if (!p) return { ok: true as const };
  if (!p.linked) throw new Error(`${p.name} reports to you. Your company admin changes who a person reports to.`);
  await tx.delete(tsCrewLinks).where(and(eq(tsCrewLinks.companyId, ctx.companyId), eq(tsCrewLinks.leadId, lead), eq(tsCrewLinks.membershipId, v.membershipId)));
  return { ok: true as const };
}
