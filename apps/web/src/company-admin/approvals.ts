import { and, eq, isNull, ne } from 'drizzle-orm';
import type { ActionContext, SessionContext } from '@orbit/core';
import type { ApprovalFlow } from '@orbit/core/portals';
import { companyPortalOn, companyPortalsByPlan } from '@orbit/core/plan-portals';
import { memberships, users, type Tx } from '@orbit/db';
import { LEAVE_ROUTES } from '@orbit/portal-hr/config';
import { route as hrRoute } from '@orbit/portal-hr/server';
import { admin as tsAdmin, workflowChoice } from '@orbit/portal-timesheet/server';
import { portalModules } from '@/portals';
import { approverList, resolveApprovers, type Approver } from './approval-people';
import { peopleAndPortals } from './people';

// Company admin > Approval workflows: who approves what in every portal the company's plan
// includes, in one place. Timesheet and HR routes are chosen here; each other portal links to the
// settings page where its approvals are set. Every portal describes its own routes (approvalFlows),
// so a change in one portal never touches another.

/** Timesheet and HR first: the routes every company uses most. */
const ORDER = ['timesheet', 'hr', 'procurement', 'sales', 'production', 'quality'];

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
