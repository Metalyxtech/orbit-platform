import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { ActionContext, SessionContext } from '@orbit/core';
import type { ApproverRef } from '@orbit/core/portals';
import { companyPortalOn } from '@orbit/core/plan-portals';
import { isNoLogin } from '@orbit/core/no-login';
import { memberships, type Tx } from '@orbit/db';
import { route as hrRoute } from '@orbit/portal-hr/server';
import { LEAVE_ROUTES } from '@orbit/portal-hr/config';
import { personChains, savePersonChains } from '@orbit/portal-timesheet/server';
import { portalModules } from '@/portals';
import { peopleAndPortals } from './people';

// Company admin > Approval workflows, kept simple:
//  - Timesheet and leave: each person has their own approvers, in order. Approver 1 is their boss
//    (supervisor), so teams, crew and leave follow it.
//  - Every other portal approves by role: who holds the approving roles there.

const APPROVER_ROLES = ['supervisor', 'project_manager', 'management', 'company_admin'];

function requireAdmin(ctx: Pick<SessionContext, 'role'>) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change approval workflows');
}

export async function approvalSetup(tx: Tx, ctx: SessionContext) {
  requireAdmin(ctx);
  const data = await peopleAndPortals(tx, ctx);
  const active = data.people.filter((p) => p.status !== 'disabled');
  const bosses = new Map((await tx.select({ id: memberships.id, sup: memberships.supervisorId }).from(memberships).where(eq(memberships.companyId, ctx.companyId))).map((r) => [r.id, r.sup]));
  const ts = data.portals.some((p) => p.id === 'timesheet');
  // Timesheet and leave: everyone who uses Timesheet (admins and management included).
  const people = active
    .filter((p) => !ts || p.access.timesheet === 'on')
    .map((p) => ({ id: p.membershipId, name: p.name, role: p.role, title: p.title, crew: isNoLogin(p.email), supervisorId: bosses.get(p.membershipId) ?? null }));
  const chains = ts
    ? await tx.transaction((sp) => personChains(sp, ctx.companyId, people)).catch(() => ({ chains: {} as Record<string, string[]>, conditional: false }))
    : { chains: {} as Record<string, string[]>, conditional: false };
  const approvers = active.filter((p) => APPROVER_ROLES.includes(p.role)).map((p) => ({ id: p.membershipId, name: p.name, role: p.role, title: p.title }));
  const leave = data.portals.some((p) => p.id === 'hr') ? { route: await hrRoute.leaveRoute(tx, ctx.companyId), routes: LEAVE_ROUTES.map((r) => ({ id: r.id, name: r.name })) } : null;

  // Role-based portals: the roles that approve there (from each portal's own flows) and who holds them.
  const roleBased: {
    id: string;
    name: string;
    settings: string | null;
    roles: { id: string; label: string; people: { id: string; name: string }[] }[];
    defaultRole: string | null;
    candidates: { id: string; name: string; on: boolean }[];
  }[] = [];
  for (const portal of data.portals.filter((p) => p.roles && p.id !== 'hr')) {
    const mod = portalModules[portal.id];
    const flows = mod.approvalFlows ? await tx.transaction((sp) => mod.approvalFlows!(sp, ctx.companyId)).catch(() => []) : [];
    const ids = [...new Set(flows.flatMap((f) => (f.who ?? []).flat()).flatMap((r: ApproverRef) => (r.kind === 'portal_role' && r.portal === portal.id ? [r.role] : [])))];
    roleBased.push({
      id: portal.id,
      name: portal.name,
      settings: flows.find((f) => f.edit)?.edit?.href ?? null,
      roles: ids.map((rid) => ({
        id: rid,
        label: portal.roles!.find((r) => r.id === rid)?.label ?? rid,
        people: active.filter((p) => p.access[portal.id] === 'on' && p.portalRole[portal.id] === rid).map((p) => ({ id: p.membershipId, name: p.name })),
      })),
      // Taking someone off an approving role puts them back on the portal's first non-approving role.
      defaultRole: portal.roles!.find((r) => !ids.includes(r.id) && r.id !== 'admin' && r.id !== 'gm')?.id ?? null,
      candidates: active.filter((p) => p.role !== 'company_admin').map((p) => ({ id: p.membershipId, name: p.name, on: p.access[portal.id] === 'on' })),
    });
  }
  return { people, chains: chains.chains, conditional: chains.conditional, approvers, roleNames: data.roleNames, timesheet: ts, leave, roleBased };
}
export type ApprovalSetup = Awaited<ReturnType<typeof approvalSetup>>;

const chainsInput = z.record(z.uuid(), z.array(z.string().regex(/^(sup|pm|role:(company_admin|management|supervisor|project_manager)|person:[0-9a-f-]{36})$/)).max(4));

/**
 * Saves who approves each person. Approver 1, when a named person, becomes that person's boss
 * (supervisor) so teams, crew and leave follow it; the timesheet flow then uses "their supervisor".
 */
export async function saveApprovalChains(tx: Tx, ctx: ActionContext, raw: { chains: Record<string, string[]> }) {
  requireAdmin(ctx);
  if (!(await companyPortalOn(tx, ctx.companyId, 'timesheet'))) throw new Error('Timesheet is not in your plan');
  const chains = chainsInput.parse(raw.chains);
  const rows = await tx.select({ id: memberships.id, status: memberships.status, sup: memberships.supervisorId }).from(memberships).where(eq(memberships.companyId, ctx.companyId));
  const live = new Set(rows.filter((r) => r.status === 'active').map((r) => r.id));
  const known = new Set(rows.map((r) => r.id));
  const boss = new Map(rows.map((r) => [r.id, r.sup]));
  const out: Record<string, string[]> = {};
  for (const [id, chain] of Object.entries(chains)) {
    if (!known.has(id)) throw new Error('Someone in the list is not in this company');
    for (const t of chain) if (t.startsWith('person:') && !live.has(t.slice(7))) throw new Error('An approver is no longer active in this company');
    if (chain.some((t) => t === `person:${id}`)) throw new Error('A person cannot approve their own timesheet');
    if (new Set(chain).size !== chain.length) throw new Error('The same approver is chosen twice for one person');
    const first = chain[0];
    if (first?.startsWith('person:')) {
      // Only write a boss that changed.
      if (boss.get(id) !== first.slice(7))
        await tx
          .update(memberships)
          .set({ supervisorId: first.slice(7) })
          .where(and(eq(memberships.id, id), eq(memberships.companyId, ctx.companyId)));
      out[id] = ['sup', ...chain.slice(1)];
    } else out[id] = chain;
  }
  await savePersonChains(tx, ctx, out);
  return { ok: true as const };
}
