import { and, eq, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { ActionContext, SessionContext } from '@orbit/core';
import type { ApprovalFlow } from '@orbit/core/portals';
import { companyPortalOn, companyPortalsByPlan } from '@orbit/core/plan-portals';
import { memberships, users, type Tx } from '@orbit/db';
import { LEAVE_ROUTES } from '@orbit/portal-hr/config';
import { route as hrRoute } from '@orbit/portal-hr/server';
import { admin as procAdmin } from '@orbit/portal-procurement/server';
import { admin as tsAdmin, workflowChoice } from '@orbit/portal-timesheet/server';
import { portalModules } from '@/portals';
import { approverList, resolveApprovers, type Approver } from './approval-people';
import { peopleAndPortals } from './people';

// Company admin > Approval workflows: who approves what in every portal the company's plan
// includes, in one place. Timesheet and HR routes are chosen here; each other portal links to the
// settings page where its approvals are set. Every portal describes its own routes (approvalFlows),
// so a change in one portal never touches another.

/** Timesheet and HR first: the routes every company uses most. */
const ORDER = ['timesheet', 'hr', 'procurement', 'sales', 'production', 'quality', 'estatedesk'];

export type ApprovalPortal = { id: string; name: string; flows: ApprovalFlow[]; error?: string };

function requireAdmin(ctx: Pick<SessionContext, 'role'>) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change approval workflows');
}

export async function approvalOverview(tx: Tx, ctx: SessionContext) {
  requireAdmin(ctx);
  const open = (await companyPortalsByPlan(tx, ctx.companyId)).open.filter((p) => portalModules[p]);
  open.sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
  // One portal at a time: they share this transaction.
  const portals: ApprovalPortal[] = [];
  for (const p of open) {
    const mod = portalModules[p];
    if (!mod.approvalFlows) continue;
    try {
      portals.push({ id: p, name: mod.manifest.name, flows: await tx.transaction((sp) => mod.approvalFlows!(sp, ctx.companyId)) });
    } catch {
      portals.push({ id: p, name: mod.manifest.name, flows: [], error: `${mod.manifest.name} is not set up yet. Open it once to finish setting it up.` });
    }
  }
  const timesheet = open.includes('timesheet') ? await tx.transaction((sp) => workflowChoice(sp, ctx.companyId)).catch(() => null) : null;
  const hr = open.includes('hr') ? { route: await hrRoute.leaveRoute(tx, ctx.companyId), routes: LEAVE_ROUTES } : null;
  // People whose supervisor steps fall to the company admin.
  const noSupervisor = (
    await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(eq(memberships.companyId, ctx.companyId), eq(memberships.status, 'active'), isNull(memberships.supervisorId), ne(memberships.role, 'company_admin'), ne(memberships.role, 'management')),
      )
  ).length;
  // Real names for every step. A failure here only hides the names, never the page.
  const flows = portals.flatMap((p) => p.flows);
  let people: Approver[] = [];
  const who = await tx
    .transaction(async (sp) => {
      const data = await peopleAndPortals(sp, ctx);
      people = approverList(data);
      return resolveApprovers(sp, ctx.companyId, data, flows);
    })
    .catch(() => ({}) as Awaited<ReturnType<typeof resolveApprovers>>);
  return { portals, timesheet, hr, noSupervisor, who, people };
}

async function needPortal(tx: Tx, ctx: ActionContext, portal: string, name: string) {
  requireAdmin(ctx);
  if (!(await companyPortalOn(tx, ctx.companyId, portal))) throw new Error(`${name} is not in your plan`);
}

export async function setTimesheetWorkflow(tx: Tx, ctx: ActionContext, input: { workflowDefinitionId: string }) {
  await needPortal(tx, ctx, 'timesheet', 'Timesheet');
  return tsAdmin.setWorkflow(tx, ctx, input);
}

export async function setLeaveRoute(tx: Tx, ctx: ActionContext, input: { route: string }) {
  await needPortal(tx, ctx, 'hr', 'HR');
  return hrRoute.setLeaveRoute(tx, ctx, input.route);
}

/** One "who checks" choice per step, from the simple builder: 'supervisor', 'project_managers', 'role:x' or 'person:id'. */
const STEP_NAME: Record<string, string> = {
  supervisor: 'Supervisor',
  project_managers: 'Project manager',
  'role:company_admin': 'Company admin',
  'role:management': 'Management',
  'role:supervisor': 'Any supervisor',
  'role:project_manager': 'Any project manager',
};

/** Saves "who checks timesheets, step by step" as the company's own flow and puts it in use. */
export async function saveSimpleTimesheetFlow(tx: Tx, ctx: ActionContext, input: { steps: string[] }) {
  await needPortal(tx, ctx, 'timesheet', 'Timesheet');
  const steps = input.steps.filter(Boolean);
  if (!steps.length) throw new Error('Choose who checks at step 1');
  if (steps.length > 4) throw new Error('Four steps at most');
  const names = await tx
    .select({ id: memberships.id, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.status, 'active')));
  const cells = steps.map((v) => {
    if (v === 'supervisor' || v === 'project_managers') return { type: v } as const;
    if (v.startsWith('role:')) {
      const role = v.slice(5);
      if (role !== 'company_admin' && role !== 'management' && role !== 'supervisor' && role !== 'project_manager') throw new Error('Choose who checks at every step');
      return { type: 'role', role } as const;
    }
    if (v.startsWith('person:')) return { type: 'person', membershipId: v.slice(7) } as const;
    throw new Error('Choose who checks at every step');
  });
  const levels = steps.map((v, i) => ({
    name: STEP_NAME[v] ?? names.find((n) => `person:${n.id}` === v)?.name ?? `Step ${i + 1}`,
    overtimeAbove: null,
    slaHours: 48,
  }));
  return tsAdmin.saveCustomWorkflow(tx, ctx, { name: 'Our approval flow', levels, rows: [{ membershipId: '*', cells }] });
}

/** What the By portal flow bars start from: timesheet steps, purchase levels and the leave route. */
export async function flowEditors(tx: Tx, ctx: SessionContext) {
  requireAdmin(ctx);
  const open = (await companyPortalsByPlan(tx, ctx.companyId)).open;
  const timesheet = open.includes('timesheet') ? await tx.transaction((sp) => workflowChoice(sp, ctx.companyId)).catch(() => null) : null;
  const procurement = open.includes('procurement')
    ? await tx
        .transaction(async (sp) => {
          const c = (await procAdmin.adminConfig(sp, ctx)).config;
          return { levels: c.levels, currency: c.money.currency, prOn: c.flow.pr_approval, poOn: c.flow.po_approval };
        })
        .catch(() => null)
    : null;
  const hr = open.includes('hr') ? { route: await hrRoute.leaveRoute(tx, ctx.companyId) } : null;
  return { timesheet: timesheet ? { steps: timesheet.simple ?? timesheet.loose, conditions: !timesheet.simple } : null, procurement, hr };
}
export type FlowEditors = Awaited<ReturnType<typeof flowEditors>>;

/** Purchase approval levels from the flow bar (same rules as Purchase > Approval rules). */
export async function savePurchaseLevels(tx: Tx, ctx: ActionContext, input: { levels: z.input<typeof levelShape>[] }) {
  await needPortal(tx, ctx, 'procurement', 'Purchase');
  // Roles are checked again by Purchase's own rules (no GM, known roles only).
  return procAdmin.saveLevels(tx, ctx, z.array(levelShape).max(8).parse(input.levels) as Parameters<typeof procAdmin.saveLevels>[2]);
}
const levelShape = z.object({ id: z.string(), name: z.string(), role: z.string(), min: z.number(), pr: z.boolean(), po: z.boolean() });

/** A person's company role from the Timesheet list: worker, supervisor, project manager or manager. */
export async function setTimesheetRole(tx: Tx, ctx: ActionContext, input: { membershipId: string; role: 'employee' | 'supervisor' | 'project_manager' | 'management' }) {
  await needPortal(tx, ctx, 'timesheet', 'Timesheet');
  const role = z.enum(['employee', 'supervisor', 'project_manager', 'management']).parse(input.role);
  await tsAdmin.updateMember(tx, ctx, { membershipId: input.membershipId, role });
  return { ok: true as const };
}
