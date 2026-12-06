import { and, eq, isNull, ne } from 'drizzle-orm';
import type { ActionContext, SessionContext } from '@orbit/core';
import type { ApprovalFlow } from '@orbit/core/portals';
import { companyPortalOn, companyPortalsByPlan } from '@orbit/core/plan-portals';
import { memberships, type Tx } from '@orbit/db';
import { LEAVE_ROUTES } from '@orbit/portal-hr/config';
import { route as hrRoute } from '@orbit/portal-hr/server';
import { admin as tsAdmin, workflowChoice } from '@orbit/portal-timesheet/server';
import { portalModules } from '@/portals';
import { resolveApprovers } from './approval-people';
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
  const who = await tx
    .transaction(async (sp) => resolveApprovers(sp, ctx.companyId, await peopleAndPortals(sp, ctx), flows))
    .catch(() => ({}) as Awaited<ReturnType<typeof resolveApprovers>>);
  return { portals, timesheet, hr, noSupervisor, who };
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
