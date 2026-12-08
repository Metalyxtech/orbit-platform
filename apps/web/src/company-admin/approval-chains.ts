import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { ActionContext, SessionContext } from '@orbit/core';
import type { ApprovalFlow, ApproverRef } from '@orbit/core/portals';
import { companyPortalOn } from '@orbit/core/plan-portals';
import { isNoLogin } from '@orbit/core/no-login';
import { memberships, type Tx } from '@orbit/db';
import { route as hrRoute } from '@orbit/portal-hr/server';
import { LEAVE_ROUTES } from '@orbit/portal-hr/config';
import { personChains, savePersonChains } from '@orbit/portal-timesheet/server';
import { portalModules } from '@/portals';
import { adminCoversQuick, coverableRoles } from './admin-covers';
import { editPart } from './linked-flows';
import { peopleAndPortals, type PeopleData } from './people';

// Company admin > Approval workflows, kept simple:
//  - Timesheet and leave: each person has their own approvers, in order. Approver 1 is their boss
//    (supervisor), so teams, crew and leave follow it.
//  - Every other portal approves by role: who holds the approving roles there.

const APPROVER_ROLES = ['supervisor', 'project_manager', 'management', 'company_admin'];

// Work that moves from one portal to the next carries on into the next portal's approvals. The app
// knows which portals hand over to which (see quality-bridge.ts); each portal describes its own steps.
// One journey, Sales to dispatch: each portal's part follows the one before and the boxes are
// numbered straight through. Portals the company does not have drop out; the journey starts at the
// first portal it has (Sales when it has Sales, else Production).
const LINKED: { id: string; name: string; end: string; flows: string[] }[] = [
  {
    id: 'journey',
    name: 'Enquiry to dispatch',
    end: 'Dispatched to the customer',
    flows: ['sales.quote', 'sales.order', 'production.release', 'production.mr', 'procurement.pr', 'procurement.po', 'quality.inspection', 'production.final_qc'],
  },
];
export type LinkedStep = { portal: string; portalName: string; flow: string; label: string; names: string[]; roleTab: string | null; role: string | null };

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

  const { roleBased, linked, portalFlows, viewOnlyLabel } = await buildFlows(tx, ctx, data);
  return { people, chains: chains.chains, conditional: chains.conditional, approvers, roleNames: data.roleNames, timesheet: ts, leave, roleBased, linked, portalFlows, viewOnlyLabel };
}
export type ApprovalSetup = Awaited<ReturnType<typeof approvalSetup>>;

/**
 * Every portal's approval flows with the people who do each step: role cards for the portal tabs,
 * the linked flows across portals, and one card per flow. Used by Approval workflows (admin, with
 * the box editors) and by Approval flows (everyone, read-only).
 */
export async function buildFlows(tx: Tx, ctx: SessionContext, data: PeopleData) {
  const active = data.people.filter((p) => p.status !== 'disabled');
  // Role-based portals: the roles that approve there (from each portal's own flows) and who holds them.
  const roleBased: {
    id: string;
    name: string;
    settings: string | null;
    roles: { id: string; label: string; people: { id: string; name: string; admin: boolean }[] }[];
    defaultRole: string | null;
    candidates: { id: string; name: string; on: boolean }[];
    /** Company admins, who can take any role listed in `coverable` (they cover it). */
    admins: { id: string; name: string }[];
    coverable: string[];
  }[] = [];
  // Company admins take roles nobody else holds (or any role they are put on): they cover them.
  const admins = active.filter((p) => p.role === 'company_admin');
  const coversBy = new Map<string, Map<string, string[]>>();
  const covering = (portal: string, role: string) => admins.filter((a) => coversBy.get(portal)?.get(a.membershipId)?.includes(role));
  const flowById = new Map<string, { portal: string; portalName: string; flow: ApprovalFlow; roles: { id: string; label: string }[] }>();
  for (const portal of data.portals.filter((p) => p.roles && p.id !== 'hr')) {
    const mod = portalModules[portal.id];
    const flows = mod.approvalFlows ? await tx.transaction((sp) => mod.approvalFlows!(sp, ctx.companyId)).catch(() => []) : [];
    const own = (refs: ApproverRef[]) => [...new Set(refs.flatMap((r) => (r.kind === 'portal_role' && r.portal === portal.id ? [r.role] : [])))];
    const ids = own(flows.flatMap((f) => (f.who ?? []).flat()));
    // Roles that do the work before the approvals (plans the work order, asks for material): listed too, so an admin can take them.
    const cards = own([...flows.flatMap((f) => (f.doers ?? []).flatMap((d) => d.who)), ...flows.flatMap((f) => (f.who ?? []).flat())]);
    const held = active.filter((p) => p.role !== 'company_admin' && p.access[portal.id] === 'on').flatMap((p) => p.portalRole[portal.id] ?? []);
    coversBy.set(
      portal.id,
      await adminCoversQuick(
        tx,
        ctx.companyId,
        portal.id,
        admins.map((a) => a.membershipId),
        held,
      ),
    );
    roleBased.push({
      id: portal.id,
      name: portal.name,
      settings: flows.find((f) => f.edit)?.edit?.href ?? null,
      roles: cards.map((rid) => ({
        id: rid,
        label: portal.roles!.find((r) => r.id === rid)?.label ?? rid,
        people: [
          ...active.filter((p) => p.role !== 'company_admin' && p.access[portal.id] === 'on' && p.portalRole[portal.id] === rid).map((p) => ({ id: p.membershipId, name: p.name, admin: false })),
          ...covering(portal.id, rid).map((p) => ({ id: p.membershipId, name: p.name, admin: true })),
        ],
      })),
      // Taking someone off an approving role puts them back on the portal's first non-approving role.
      defaultRole: portal.roles!.find((r) => !ids.includes(r.id) && r.id !== 'admin' && r.id !== 'gm')?.id ?? null,
      candidates: active.filter((p) => p.role !== 'company_admin').map((p) => ({ id: p.membershipId, name: p.name, on: p.access[portal.id] === 'on' })),
      admins: admins.map((p) => ({ id: p.membershipId, name: p.name })),
      coverable: [...coverableRoles(portal.id)],
    });
    for (const f of flows) flowById.set(f.id, { portal: portal.id, portalName: portal.name, flow: f, roles: portal.roles! });
  }

  // Each flow as a part: its steps with the people who hold the role, the box editor where the
  // portal lets the steps be set, and who views it (GM, owner, CEO: they stop and comment, never approve).
  const holders = (ref: ApproverRef) =>
    ref.kind === 'portal_role'
      ? [
          ...active.filter((p) => p.role !== 'company_admin' && p.access[ref.portal] === 'on' && p.portalRole[ref.portal] === ref.role).map((p) => p.name),
          ...covering(ref.portal, ref.role).map((p) => `${p.name} (admin)`),
        ]
      : [];
  const viewers = active.filter((p) => p.role === 'management').map((p) => p.name);
  const partOf = (id: string) => {
    const f = flowById.get(id);
    if (!f) return null;
    const steps: LinkedStep[] = f.flow.steps.map((label, i) => {
      const refs = f.flow.who?.[i] ?? [];
      const tab = refs.find((r) => r.kind === 'portal_role');
      return { portal: f.portal, portalName: f.portalName, flow: f.flow.name, label, names: refs.flatMap(holders), roleTab: tab && tab.kind === 'portal_role' ? tab.portal : null, role: tab && tab.kind === 'portal_role' ? tab.role : null };
    });
    const inPortal = (role: string) => holders({ kind: 'portal_role', portal: f.portal, role });
    // Who does the work before the approvals: numbered boxes ahead of them, never edited here.
    const doers: LinkedStep[] = (f.flow.doers ?? []).map((d) => {
      const tab = d.who.find((r) => r.kind === 'portal_role');
      return { portal: f.portal, portalName: f.portalName, flow: f.flow.name, label: d.label, names: d.who.flatMap(holders), roleTab: tab && tab.kind === 'portal_role' ? tab.portal : null, role: tab && tab.kind === 'portal_role' ? tab.role : null };
    });
    return {
      portal: f.portal,
      portalName: f.portalName,
      flow: f.flow.name,
      doers,
      steps,
      off: steps.length === 0 ? (f.flow.note ?? 'Switched off') : null,
      edit: editPart(f.flow.id, f.flow.who ?? [], f.roles, inPortal),
      viewOnly: [...new Set([...viewers, ...(f.roles.some((r) => r.id === 'gm') ? inPortal('gm') : [])])],
    };
  };
  // In the journey, a requisition after Production's material request is raised by Production itself:
  // no "site engineer raises it" box there.
  const RAISED_BY_PRODUCTION = new Set(['procurement.pr']);
  const linked = LINKED.map((l) => {
    const parts = l.flows.flatMap((id, i) => {
      const part = partOf(id);
      if (!part) return [];
      const afterProduction = l.flows.slice(0, i).some((f) => f === 'production.mr' && flowById.has(f));
      return [afterProduction && RAISED_BY_PRODUCTION.has(id) ? { ...part, doers: [] } : part];
    });
    // Starts where the first part the company has starts.
    const first = l.flows.map((id) => flowById.get(id)).find(Boolean);
    return { id: l.id, name: l.name, start: first?.flow.start ?? '', end: l.end, parts };
  }).filter(
    (l) => new Set(l.parts.map((p) => p.portal)).size > 1,
  );
  // Each portal's own flows, one card per flow (for the portal's tab).
  const portalFlows: Record<string, typeof linked> = {};
  for (const [id, f] of flowById) {
    const part = partOf(id)!;
    (portalFlows[f.portal] ??= []).push({ id, name: f.flow.name, start: f.flow.start ?? '', end: f.flow.note ?? 'Approved', parts: [part] });
  }
  const viewOnlyLabel = data.roleNames.management ?? 'GM';
  return { roleBased, linked, portalFlows, viewOnlyLabel };
}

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
