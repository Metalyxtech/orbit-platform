import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  activateRequestedPortals,
  audit,
  readMemberPortals,
  setMemberPortal,
  settingsValidator,
  upsertWeeklyReminder,
  type ActionContext,
  type SessionContext,
} from '@orbit/core';
import {
  companyPortals,
  correctionRequests,
  costCodes,
  memberships,
  projects,
  timesheetEntries,
  timesheets,
  tsSettings,
  users,
  workflowDefinitionColumns,
  workflowDefinitions,
  type Tx,
} from '@orbit/db';
import { companyPortalOn } from '@orbit/core/plan-portals';
import { projectsFromSalesOrders, salesOrdersWithoutProject } from '@orbit/core/sales-projects';
import { addDays, weekNumber, weekStartFor } from '../calc';
import { timesheetManifest } from '../manifest';
import type { WorkflowDefinition } from '@orbit/core/workflow';
import { assertRole, boundWorkflow, loadSettings, membersById } from './shared';

// ---------- Timesheet settings (form generated from manifest.settingsSchema) ----------

export async function getSettings(tx: Tx, ctx: SessionContext) {
  assertRole(ctx, 'company_admin');
  const [settings, wf] = await Promise.all([loadSettings(tx, ctx.companyId), boundWorkflow(tx, ctx.companyId)]);
  return {
    values: settings,
    workflow: { id: wf.id, name: wf.name, version: wf.version, description: wf.description },
    timezone: ctx.timezone,
  };
}

// ---------- Approval workflow (chosen from the SteelConnect360 library) ----------

/** Latest version of every Timesheet workflow in the library. */
export async function listWorkflows(tx: Tx) {
  const rows = await tx
    .select({ id: workflowDefinitions.id, key: workflowDefinitions.key, version: workflowDefinitions.version, name: workflowDefinitions.name, description: workflowDefinitions.description, definition: workflowDefinitions.definition })
    .from(workflowDefinitions)
    .where(sql`${workflowDefinitions.key} like 'timesheet.%'`)
    .orderBy(asc(workflowDefinitions.key), desc(workflowDefinitions.version));
  const latest = rows.filter((r, i) => i === 0 || rows[i - 1].key !== r.key);
  return latest.map(({ definition, ...r }) => ({
    ...r,
    custom: r.key.startsWith('timesheet.custom.'),
    steps: (definition as { steps: { name: string; reason?: string }[] }).steps.map((st) => (st.reason ? `${st.name} (${st.reason.toLowerCase()})` : st.name)),
  }));
}

/** Binds a library workflow to this company's Timesheet portal. Timesheets already in approval keep their route. */
export async function setWorkflow(tx: Tx, ctx: ActionContext, input: { workflowDefinitionId: string }) {
  assertRole(ctx, 'company_admin');
  const id = z.uuid().parse(input.workflowDefinitionId);
  const [def] = await tx.select(workflowDefinitionColumns).from(workflowDefinitions).where(eq(workflowDefinitions.id, id));
  if (!def || !def.key.startsWith('timesheet.')) throw new Error('Choose a Timesheet workflow');
  await tx
    .insert(companyPortals)
    .values({ companyId: ctx.companyId, portal: timesheetManifest.id, enabled: true, workflowDefinitionId: id })
    .onConflictDoUpdate({ target: [companyPortals.companyId, companyPortals.portal], set: { workflowDefinitionId: id } });
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'workflow.bind',
    entity: 'company_portals',
    entityId: ctx.companyId,
    data: { key: def.key, version: def.version },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}

const validator = settingsValidator(timesheetManifest.settingsSchema);

/** tsSettings.update: validated with Zod, audited, and the weekly reminder timer is moved. */
export async function updateSettings(tx: Tx, ctx: ActionContext, raw: unknown) {
  assertRole(ctx, 'company_admin');
  const v = validator.parse(raw) as Omit<typeof tsSettings.$inferInsert, 'companyId'>;
  const before = await loadSettings(tx, ctx.companyId);
  await tx
    .insert(tsSettings)
    .values({ ...v, companyId: ctx.companyId })
    .onConflictDoUpdate({ target: tsSettings.companyId, set: v });
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'ts_settings.update',
    entity: 'ts_settings',
    entityId: ctx.companyId,
    data: { before, after: v },
    requestId: ctx.requestId,
  });
  ctx.effects.after.push(() =>
    upsertWeeklyReminder(ctx.companyId, v.reminderDow ?? 6, v.reminderTime ?? '16:00', ctx.timezone),
  );
  return { ok: true as const };
}

// ---------- Projects and cost codes ----------

export async function listProjects(tx: Tx, ctx: SessionContext) {
  assertRole(ctx, 'company_admin');
  const rows = await tx
    .select({ id: projects.id, code: projects.code, name: projects.name, status: projects.status, pmId: projects.pmId })
    .from(projects)
    .orderBy(asc(projects.code));
  const codes = await tx
    .select({ id: costCodes.id, projectId: costCodes.projectId, code: costCodes.code, name: costCodes.name, active: costCodes.active })
    .from(costCodes)
    .orderBy(asc(costCodes.code));
  const pms = await membersById(tx, rows.map((r) => r.pmId).filter((x): x is string => !!x));
  return rows.map((r) => {
    const list = codes.filter((c) => c.projectId === r.id);
    return {
      ...r,
      codes: list,
      costCodes: list.filter((c) => c.active).length,
      pm: r.pmId ? (pms.get(r.pmId)?.name ?? '') : 'Company admin',
    };
  });
}

/** Won sales orders with no project yet; null when the company does not use Sales. */
export async function salesOrdersToAdd(tx: Tx, ctx: SessionContext) {
  assertRole(ctx, 'company_admin');
  if (!(await companyPortalOn(tx, ctx.companyId, 'sales'))) return null;
  return salesOrdersWithoutProject(tx, ctx.companyId);
}

/** Adds a project (with starting cost codes) for every won sales order that has none. */
export async function addSalesOrderProjects(tx: Tx, ctx: ActionContext) {
  assertRole(ctx, 'company_admin');
  if (!(await companyPortalOn(tx, ctx.companyId, 'sales'))) throw new Error('Sales is not in your plan');
  return { added: await projectsFromSalesOrders(tx, ctx) };
}

/** People who can manage a project: active project managers and company admins. */
export async function listManagers(tx: Tx, ctx: SessionContext) {
  assertRole(ctx, 'company_admin');
  return tx
    .select({ membershipId: memberships.id, name: users.name, role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.companyId, ctx.companyId),
        eq(memberships.status, 'active'),
        inArray(memberships.role, ['project_manager', 'company_admin']),
      ),
    )
    .orderBy(asc(users.name));
}

const projectInput = z.object({
  id: z.uuid().optional(),
  code: z.string().trim().min(1, 'Enter a project code').max(40),
  name: z.string().trim().min(2, 'Enter a project name').max(160),
  pmId: z.uuid().nullable().optional(),
  status: z.enum(['active', 'closed']).optional(),
});

/** Adds or edits a project. Codes are unique within the company. */
export async function saveProject(tx: Tx, ctx: ActionContext, raw: z.input<typeof projectInput>) {
  assertRole(ctx, 'company_admin');
  const input = projectInput.parse(raw);
  const [clash] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.companyId, ctx.companyId), sql`lower(${projects.code}) = lower(${input.code})`));
  if (clash && clash.id !== input.id) throw new Error(`Project code ${input.code} is already used`);
  const values = { code: input.code, name: input.name, pmId: input.pmId ?? null, ...(input.status ? { status: input.status } : {}) };
  const [row] = input.id
    ? await tx
        .update(projects)
        .set(values)
        .where(and(eq(projects.id, input.id), eq(projects.companyId, ctx.companyId)))
        .returning({ id: projects.id })
    : await tx.insert(projects).values({ ...values, companyId: ctx.companyId }).returning({ id: projects.id });
  if (!row) throw new Error('Project not found');
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: input.id ? 'project.update' : 'project.create',
    entity: 'projects',
    entityId: row.id,
    data: values,
    requestId: ctx.requestId,
  });
  return { id: row.id };
}

const costCodeInput = z.object({
  id: z.uuid().optional(),
  projectId: z.uuid(),
  code: z.string().trim().min(1, 'Enter a cost code').max(40),
  name: z.string().trim().min(2, 'Enter a cost code name').max(160),
  active: z.boolean().optional(),
});

/** Adds or edits a cost code under a project. Turning one off hides it from new entries only. */
export async function saveCostCode(tx: Tx, ctx: ActionContext, raw: z.input<typeof costCodeInput>) {
  assertRole(ctx, 'company_admin');
  const input = costCodeInput.parse(raw);
  const [clash] = await tx
    .select({ id: costCodes.id })
    .from(costCodes)
    .where(and(eq(costCodes.projectId, input.projectId), sql`lower(${costCodes.code}) = lower(${input.code})`));
  if (clash && clash.id !== input.id) throw new Error(`Cost code ${input.code} already exists on this project`);
  const values = { code: input.code, name: input.name, ...(input.active === undefined ? {} : { active: input.active }) };
  const [row] = input.id
    ? await tx
        .update(costCodes)
        .set(values)
        .where(and(eq(costCodes.id, input.id), eq(costCodes.companyId, ctx.companyId)))
        .returning({ id: costCodes.id })
    : await tx
        .insert(costCodes)
        .values({ ...values, companyId: ctx.companyId, projectId: input.projectId })
        .returning({ id: costCodes.id });
  if (!row) throw new Error('Cost code not found');
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: input.id ? 'cost_code.update' : 'cost_code.create',
    entity: 'cost_codes',
    entityId: row.id,
    data: values,
    requestId: ctx.requestId,
  });
  return { id: row.id };
}

/**
 * The Add project / Edit project form: the project and its cost codes saved together (all or
 * nothing). Codes with an id are edited, the rest added; codes left out are not touched.
 */
export async function saveProjectWithCodes(
  tx: Tx,
  ctx: ActionContext,
  input: { project: z.input<typeof projectInput>; codes: { id?: string; code: string; name: string }[] },
) {
  assertRole(ctx, 'company_admin');
  const codes = input.codes.map((c) => ({ ...c, code: c.code.trim(), name: c.name.trim() })).filter((c) => c.id || c.code || c.name);
  const half = codes.find((c) => !c.code || c.name.length < 2);
  if (half) throw new Error(half.code ? `Give cost code ${half.code} a description` : `Give "${half.name}" a cost code`);
  const seen = new Set<string>();
  for (const c of codes) {
    const k = c.code.toLowerCase();
    if (seen.has(k)) throw new Error(`Cost code ${c.code} is listed twice`);
    seen.add(k);
  }
  const { id } = await saveProject(tx, ctx, input.project);
  for (const c of codes) await saveCostCode(tx, ctx, { id: c.id, projectId: id, code: c.code, name: c.name });
  return { id, codes: codes.length };
}

const customKey = (companyId: string) => `timesheet.custom.${companyId}`;

const cellInput = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('supervisor') }),
    z.object({ type: z.literal('project_managers') }),
    z.object({ type: z.literal('role'), role: z.enum(['supervisor', 'project_manager', 'company_admin', 'management']) }),
    z.object({ type: z.literal('person'), membershipId: z.uuid() }),
  ])
  .nullable(); // null = this level does not apply to the row
const matrixInput = z.object({
  name: z.string().trim().min(2, 'Give the workflow a name').max(80),
  levels: z
    .array(
      z.object({
        name: z.string().trim().min(2, 'Give every approval level a name').max(60),
        overtimeAbove: z.number().min(0).max(100).nullable().optional(),
        slaHours: z.number().int().min(1).max(168),
      }),
    )
    .min(1, 'Add at least one approval level')
    .max(6, 'Six approval levels at most'),
  /** First row is everyone else ('*'); then one row per employee with their own approvers. */
  rows: z
    .array(z.object({ membershipId: z.union([z.literal('*'), z.uuid()]), cells: z.array(cellInput) }))
    .min(1)
    .max(500),
});
export type CustomWorkflowInput = z.input<typeof matrixInput>;

/**
 * Saves the company's approval matrix as a new workflow version and puts it in use. Each level
 * becomes one step whose approver depends on who submitted; an empty cell skips that level for
 * that person. Earlier versions stay, so timesheets in approval keep their route.
 */
export async function saveCustomWorkflow(tx: Tx, ctx: ActionContext, raw: CustomWorkflowInput) {
  assertRole(ctx, 'company_admin');
  const input = matrixInput.parse(raw);
  const ids = input.rows.map((r) => r.membershipId);
  if (ids[0] !== '*') throw new Error('The first row must be "Everyone else"');
  if (new Set(ids).size !== ids.length) throw new Error('Each employee can have only one row');
  if (input.rows.some((r) => r.cells.length !== input.levels.length)) throw new Error('Every row needs a cell for each level');

  const named = new Set<string>(ids.filter((i) => i !== '*'));
  for (const r of input.rows) for (const c of r.cells) if (c?.type === 'person') named.add(c.membershipId);
  if (named.size) {
    const found = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.status, 'active'), inArray(memberships.id, [...named])));
    if (found.length !== named.size) throw new Error('Someone in the matrix is no longer active in this company');
  }

  const steps = input.levels.map((lv, j) => {
    const cells: Record<string, NonNullable<z.infer<typeof cellInput>>> = {};
    const skipped: string[] = [];
    const applies: string[] = [];
    for (const r of input.rows) {
      const c = r.cells[j];
      if (c) cells[r.membershipId] = c;
      if (r.membershipId === '*') continue;
      (c ? applies : skipped).push(r.membershipId);
    }
    const everyone = !!cells['*'];
    if (!everyone && applies.length === 0) throw new Error(`Nobody is approved at level "${lv.name}". Fill a cell or remove the level.`);
    const who = everyone
      ? skipped.length
        ? { submitter: 'notIn' as const, ids: skipped }
        : null
      : { submitter: 'in' as const, ids: applies };
    const ot = lv.overtimeAbove != null ? { field: 'overtimeHours', op: 'gt' as const, value: lv.overtimeAbove } : null;
    const conds = [who, ot].filter((c) => c !== null);
    return {
      id: `level${j + 1}`,
      name: lv.name,
      approver: { type: 'matrix' as const, cells },
      ...(conds.length ? { when: conds.length === 1 ? conds[0] : { all: conds } } : {}),
      ...(ot ? { reason: `Because overtime > ${lv.overtimeAbove!.toFixed(1)} h` } : {}),
      slaHours: lv.slaHours,
      remindAfterHours: Math.max(1, Math.round(lv.slaHours * 0.66)),
    };
  });

  const key = customKey(ctx.companyId);
  const [{ v }] = await tx
    .select({ v: sql<number>`coalesce(max(${workflowDefinitions.version}), 0)::int` })
    .from(workflowDefinitions)
    .where(eq(workflowDefinitions.key, key));
  const [def] = await tx
    .insert(workflowDefinitions)
    .values({
      key,
      version: v + 1,
      name: input.name,
      description: `Approval matrix built by your company admin: ${input.levels.length} level${input.levels.length > 1 ? 's' : ''}, ${input.rows.length - 1} employee-specific row${input.rows.length === 2 ? '' : 's'}.`,
      definition: { steps },
      companyId: ctx.companyId,
    })
    .returning({ id: workflowDefinitions.id });
  await setWorkflow(tx, ctx, { workflowDefinitionId: def.id });
  return { id: def.id };
}

/** Approval workflow page: the chosen flow, the choices, and who approves whom. */
export async function workflowOverview(tx: Tx, ctx: SessionContext) {
  assertRole(ctx, 'company_admin');
  const [wf, options, people, projs] = await Promise.all([
    boundWorkflow(tx, ctx.companyId),
    listWorkflows(tx),
    listUsers(tx, ctx),
    listProjects(tx, ctx),
  ]);
  const [custom] = await tx
    .select({ name: workflowDefinitions.name, definition: workflowDefinitions.definition })
    .from(workflowDefinitions)
    .where(eq(workflowDefinitions.key, customKey(ctx.companyId)))
    .orderBy(desc(workflowDefinitions.version))
    .limit(1);
  return {
    current: { id: wf.id, name: wf.name, definition: wf.definition },
    custom: custom ? { name: custom.name, definition: custom.definition as WorkflowDefinition } : null,
    members: people
      .filter((p) => p.status === 'active')
      .map((p) => ({ membershipId: p.membershipId, name: p.name, role: p.role, title: p.title })),
    options,
    people: people
      .filter((p) => p.status === 'active')
      .map((p) => ({ name: p.name, role: p.role, supervisor: p.supervisor || null })),
    projects: projs.filter((p) => p.status === 'active').map((p) => ({ code: p.code, name: p.name, pm: p.pmId ? p.pm : null })),
  };
}

export interface CsvPreviewRow {
  line: number;
  projectCode: string;
  projectName: string;
  pmEmail: string;
  costCode: string;
  costCodeName: string;
  errors: string[];
}

const HEADER = ['project_code', 'project_name', 'pm_email', 'cost_code', 'cost_code_name'];

/** Minimal RFC 4180 parser (quoted fields, commas and new lines inside quotes). */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      out.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    out.push(row);
  }
  return out.filter((r) => r.some((c) => c.trim() !== ''));
}

/** costCodes.importCsv: dryRun returns a per-row preview with errors; otherwise upserts. */
export async function importCsv(tx: Tx, ctx: ActionContext, input: { csv: string; dryRun: boolean }) {
  assertRole(ctx, 'company_admin');
  const rows = parseCsv(z.string().max(1_000_000).parse(input.csv));
  const header = rows.shift()?.map((h) => h.trim().toLowerCase());
  if (!header || HEADER.some((h, i) => header[i] !== h)) {
    return { ok: false as const, error: `The first line must be: ${HEADER.join(',')}`, preview: [] };
  }

  const people = await tx
    .select({ id: memberships.id, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.companyId, ctx.companyId));
  const byEmail = new Map(people.map((p) => [p.email.toLowerCase(), p.id]));

  const seen = new Set<string>();
  const preview: CsvPreviewRow[] = rows.map((r, i) => {
    const [projectCode = '', projectName = '', pmEmail = '', costCode = '', costCodeName = ''] = r.map((c) => c.trim());
    const errors: string[] = [];
    if (!projectCode) errors.push('project_code is empty');
    if (!projectName) errors.push('project_name is empty');
    if (pmEmail && !byEmail.has(pmEmail.toLowerCase())) errors.push(`${pmEmail} is not a user in this company`);
    if (!costCode) errors.push('cost_code is empty');
    if (!costCodeName) errors.push('cost_code_name is empty');
    const key = `${projectCode}/${costCode}`;
    if (seen.has(key)) errors.push('Duplicate row');
    seen.add(key);
    return { line: i + 2, projectCode, projectName, pmEmail, costCode, costCodeName, errors };
  });

  const hasErrors = preview.some((p) => p.errors.length);
  if (input.dryRun || hasErrors) return { ok: !hasErrors, preview, imported: 0 };

  let imported = 0;
  for (const p of preview) {
    const pmId = p.pmEmail ? byEmail.get(p.pmEmail.toLowerCase()) : null;
    const [proj] = await tx
      .insert(projects)
      .values({ companyId: ctx.companyId, code: p.projectCode, name: p.projectName, pmId })
      .onConflictDoUpdate({ target: [projects.companyId, projects.code], set: { name: p.projectName, pmId } })
      .returning();
    const [existing] = await tx
      .select({ id: costCodes.id })
      .from(costCodes)
      .where(and(eq(costCodes.projectId, proj.id), eq(costCodes.code, p.costCode)));
    if (existing) await tx.update(costCodes).set({ name: p.costCodeName, active: true }).where(eq(costCodes.id, existing.id));
    else await tx.insert(costCodes).values({ companyId: ctx.companyId, projectId: proj.id, code: p.costCode, name: p.costCodeName });
    imported++;
  }
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'cost_codes.import_csv',
    entity: 'cost_codes',
    data: { rows: imported },
    requestId: ctx.requestId,
  });
  return { ok: true as const, preview, imported };
}

// ---------- Users ----------

export async function listUsers(tx: Tx, ctx: SessionContext) {
  assertRole(ctx, 'company_admin');
  const rows = await tx
    .select({
      membershipId: memberships.id,
      name: users.name,
      email: users.email,
      role: memberships.role,
      title: memberships.title,
      status: memberships.status,
      supervisorId: memberships.supervisorId,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    // Removed people stay in the table for history only (text compare works before migration 0007).
    .where(and(eq(memberships.companyId, ctx.companyId), sql`${memberships.status}::text <> 'removed'`))
    .orderBy(asc(memberships.status), asc(users.name));
  const names = new Map(rows.map((r) => [r.membershipId, r.name]));
  return rows.map((r) => ({ ...r, supervisor: r.supervisorId ? (names.get(r.supervisorId) ?? '') : '' }));
}

/** Portals of the company (on or requested) and each person's portal rows, for the Users page. */
export async function portalAccess(tx: Tx, ctx: SessionContext) {
  assertRole(ctx, 'company_admin');
  const company = await tx
    .select({ portal: companyPortals.portal, enabled: companyPortals.enabled })
    .from(companyPortals)
    .where(eq(companyPortals.companyId, ctx.companyId));
  const ids = (await tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.companyId, ctx.companyId))).map((m) => m.id);
  return { company, rows: await readMemberPortals(tx, ids) };
}

const portalChange = z.object({
  membershipId: z.uuid(),
  portal: z.string().min(1).max(40),
  action: z.enum(['request', 'remove', 'cancel']),
});

/**
 * Company admin changes a person's portals, effective at once. SteelConnect360 approves portals per company
 * (Company portals); inside them the company admin decides who uses what.
 */
export async function changeMemberPortal(tx: Tx, ctx: ActionContext, raw: z.input<typeof portalChange>) {
  assertRole(ctx, 'company_admin');
  const input = portalChange.parse(raw);
  const [m] = await tx
    .select({ id: memberships.id, role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.id, input.membershipId), eq(memberships.companyId, ctx.companyId)));
  if (!m) throw new Error('Person not found');
  if (m.role === 'company_admin' || m.role === 'management') throw new Error('Admins and management use every portal the company has');
  const [cp] = await tx
    .select({ enabled: companyPortals.enabled })
    .from(companyPortals)
    .where(and(eq(companyPortals.companyId, ctx.companyId), eq(companyPortals.portal, input.portal)));
  if (!cp?.enabled && input.action === 'request') throw new Error('Your company does not have that portal yet. Request it in Company portals first.');
  // The company has this portal (SteelConnect360 approved it), so the admin's choice applies at once.
  const status = input.action === 'request' ? ('active' as const) : ('off' as const);
  await setMemberPortal(tx, ctx.companyId, m.id, input.portal, status);
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: `member_portal.${input.action}`,
    entity: 'memberships',
    entityId: m.id,
    data: { portal: input.portal },
    requestId: ctx.requestId,
  });
  return { status };
}

const memberUpdate = z.object({
  membershipId: z.uuid(),
  role: z.enum(['employee', 'supervisor', 'project_manager', 'company_admin', 'management']).optional(),
  status: z.enum(['pending', 'active', 'disabled']).optional(),
  title: z.string().max(100).nullable().optional(),
  supervisorId: z.uuid().nullable().optional(),
});

export async function updateMember(tx: Tx, ctx: ActionContext, raw: z.input<typeof memberUpdate>) {
  assertRole(ctx, 'company_admin');
  const { membershipId, ...set } = memberUpdate.parse(raw);
  if (set.supervisorId === membershipId) throw new Error('A person cannot be their own supervisor');

  const inCompany = eq(memberships.companyId, ctx.companyId);
  const [target] = await tx.select().from(memberships).where(and(eq(memberships.id, membershipId), inCompany)).for('update');
  if (!target || target.status === 'removed') throw new Error('User not found');

  if (membershipId === ctx.membershipId && set.status && set.status !== 'active') {
    throw new Error('You cannot disable your own account. Ask another company admin.');
  }
  // The supervisor must be an active member of this company (never an id from elsewhere).
  if (set.supervisorId) {
    const [sup] = await tx
      .select({ status: memberships.status })
      .from(memberships)
      .where(and(eq(memberships.id, set.supervisorId), inCompany));
    if (!sup || sup.status !== 'active') throw new Error('Choose an active user as supervisor');
  }
  // Never leave the company without an active admin (nobody could manage people or settings).
  const losesAdmin =
    target.role === 'company_admin' &&
    target.status === 'active' &&
    ((set.role && set.role !== 'company_admin') || (set.status && set.status !== 'active'));
  if (losesAdmin) {
    const admins = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(inCompany, eq(memberships.role, 'company_admin'), eq(memberships.status, 'active')));
    if (!admins.some((a) => a.id !== membershipId)) {
      throw new Error('A company needs at least one active company admin. Make someone else an admin first.');
    }
  }
  await tx.update(memberships).set(set).where(and(eq(memberships.id, membershipId), eq(memberships.companyId, ctx.companyId)));
  if (set.status === 'active') await activateRequestedPortals(tx, [membershipId]);
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'membership.update',
    entity: 'memberships',
    entityId: membershipId,
    data: set,
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}

const memberAdd = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email')),
  name: z.string().trim().min(2).max(120),
  role: z.enum(['employee', 'supervisor', 'project_manager', 'company_admin', 'management']),
  title: z.string().trim().max(100).optional(),
  supervisorId: z.uuid().nullable().optional(),
});

/** Adds a person to this company. They sign in with that email and land straight in the company. */
export async function addMember(tx: Tx, ctx: ActionContext, raw: z.input<typeof memberAdd>) {
  assertRole(ctx, 'company_admin');
  const input = memberAdd.parse(raw);
  // users is identity (no RLS). A placeholder WorkOS id is replaced at first sign-in, matched by email.
  await tx
    .insert(users)
    .values({ workosUserId: `invited|${input.email}`, email: input.email, name: input.name })
    .onConflictDoNothing({ target: users.email });
  const [user] = await tx.select().from(users).where(eq(users.email, input.email));
  const [existing] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.userId, user.id)));
  if (existing) throw new Error(`${input.email} is already in this company`);
  const [m] = await tx
    .insert(memberships)
    .values({
      companyId: ctx.companyId,
      userId: user.id,
      role: input.role,
      title: input.title || null,
      supervisorId: input.supervisorId ?? null,
      status: 'active',
    })
    .returning({ id: memberships.id });
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'membership.add',
    entity: 'memberships',
    entityId: m.id,
    data: { email: input.email, role: input.role },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}

// ---------- Correction requests ----------

export async function listCorrections(tx: Tx, ctx: SessionContext) {
  assertRole(ctx, 'company_admin');
  const rows = await tx
    .select({
      id: correctionRequests.id,
      reason: correctionRequests.reason,
      createdAt: correctionRequests.createdAt,
      weekStart: timesheets.weekStart,
      employee: users.name,
    })
    .from(correctionRequests)
    .innerJoin(timesheets, eq(timesheets.id, correctionRequests.timesheetId))
    .innerJoin(memberships, eq(memberships.id, timesheets.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(correctionRequests.status, 'open'))
    .orderBy(desc(correctionRequests.createdAt));
  return rows.map((r) => ({ ...r, week: weekNumber(r.weekStart), createdAt: r.createdAt.toISOString() }));
}

/** Approving reopens the week as a new revision (draft copy); the approved version stays on record. */
export async function decideCorrection(tx: Tx, ctx: ActionContext, input: { id: string; approve: boolean }) {
  assertRole(ctx, 'company_admin');
  const [cr] = await tx.select().from(correctionRequests).where(eq(correctionRequests.id, input.id)).for('update');
  if (!cr || cr.status !== 'open') throw new Error('This request was already decided');
  await tx
    .update(correctionRequests)
    .set({ status: input.approve ? 'approved' : 'declined', decidedBy: ctx.membershipId, decidedAt: new Date() })
    .where(eq(correctionRequests.id, cr.id));
  if (!input.approve) return { ok: true as const };

  const [old] = await tx.select().from(timesheets).where(eq(timesheets.id, cr.timesheetId));
  const [copy] = await tx
    .insert(timesheets)
    .values({
      companyId: ctx.companyId,
      membershipId: old.membershipId,
      weekStart: old.weekStart,
      revision: old.revision + 1,
      totalHours: old.totalHours,
      overtimeHours: old.overtimeHours,
      maxDayHours: old.maxDayHours,
      note: old.note,
      createdStage: ctx.companyStage,
    })
    .returning();
  const entries = await tx.select().from(timesheetEntries).where(eq(timesheetEntries.timesheetId, old.id));
  if (entries.length) {
    await tx.insert(timesheetEntries).values(entries.map(({ id: _id, ...e }) => ({ ...e, timesheetId: copy.id })));
  }
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'timesheet.correction_approved',
    entity: 'timesheets',
    entityId: copy.id,
    data: { from: old.id, revision: copy.revision },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}

// ---------- Team overview ----------

export async function teamOverview(tx: Tx, ctx: SessionContext, input: { weekStart?: string }) {
  assertRole(ctx, 'supervisor', 'project_manager', 'management');
  const settings = await loadSettings(tx, ctx.companyId);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  const weekStart = weekStartFor(input.weekStart ?? addDays(today, -7), settings.weekStart);
  const team = await tx
    .select({ membershipId: memberships.id, name: users.name, title: memberships.title })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.companyId, ctx.companyId),
        eq(memberships.status, 'active'),
        ctx.role === 'company_admin' || ctx.role === 'management' ? undefined : eq(memberships.supervisorId, ctx.membershipId),
      ),
    )
    .orderBy(asc(users.name));
  const sheets = team.length
    ? await tx
        .select()
        .from(timesheets)
        .where(and(eq(timesheets.weekStart, weekStart), inArray(timesheets.membershipId, team.map((t) => t.membershipId))))
        .orderBy(desc(timesheets.revision))
    : [];
  return {
    weekStart,
    week: weekNumber(weekStart),
    rows: team.map((m) => {
      const s = sheets.find((x) => x.membershipId === m.membershipId);
      return { ...m, status: s?.status ?? ('not_started' as const), total: s?.totalHours ?? 0, overtime: s?.overtimeHours ?? 0 };
    }),
  };
}
