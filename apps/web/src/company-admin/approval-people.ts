import { and, eq, isNotNull } from 'drizzle-orm';
import type { ApprovalFlow, ApproverRef } from '@orbit/core/portals';
import { memberships, projects, type Tx } from '@orbit/db';
import type { PeopleData } from './people';

// Turns each approval step ("Sales manager") into the real people who do it today, so the
// Approval workflows diagram can say "Ravi, Meena" instead of a role name. Read-only.

/** `access` is false when choosing them also gives them that portal. */
export type Person = { id: string; name: string; access: boolean };
/** Who does one step. `pick` is set when nobody does it yet and the admin can choose someone. */
export type StepWho = { names: string[]; more: number; hint?: string; link?: { href: string; label: string }; pick?: { portal: string; role: string; roleName: string; candidates: Person[] } };

const SHOW = 3;

export async function resolveApprovers(tx: Tx, companyId: string, data: PeopleData, flows: ApprovalFlow[]) {
  const active = data.people.filter((p) => p.status === 'active');
  const byId = new Map(active.map((p) => [p.membershipId, p]));
  const ids = async (rows: Promise<{ id: string | null }[]>) => [...new Set((await rows).map((r) => r.id).filter((v): v is string => !!v))];
  const bosses = await ids(
    tx
      .selectDistinct({ id: memberships.supervisorId })
      .from(memberships)
      .where(and(eq(memberships.companyId, companyId), eq(memberships.status, 'active'), isNotNull(memberships.supervisorId))),
  );
  const pms = await ids(
    tx
      .selectDistinct({ id: projects.pmId })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), eq(projects.status, 'active'), isNotNull(projects.pmId))),
  );
  const named = (list: string[]) => list.map((id) => byId.get(id)?.name).filter((n): n is string => !!n);
  const roleName = (portal: string, role: string) => data.portals.find((p) => p.id === portal)?.roles?.find((r) => r.id === role)?.label ?? role;

  const one = (ref: ApproverRef): { names: string[]; hint?: string; link?: StepWho['link'] } => {
    switch (ref.kind) {
      case 'supervisor':
        return { names: named(bosses), hint: 'Each worker’s own boss', link: { href: '/timesheet/admin/users', label: 'Set each worker’s boss' } };
      case 'project_managers':
        return { names: named(pms), hint: 'The manager of that project', link: { href: '/timesheet/admin/projects', label: 'Set project managers' } };
      case 'company_role':
        return { names: active.filter((p) => p.role === ref.role).map((p) => p.name) };
      case 'portal_role':
        return { names: active.filter((p) => p.access[ref.portal] === 'on' && p.portalRole[ref.portal] === ref.role).map((p) => p.name) };
      case 'person':
        return { names: named([ref.membershipId]) };
      case 'matrix':
        return { names: [], hint: 'Set for each worker in Timesheet' };
      case 'auto':
        return { names: [], hint: 'Happens by itself' };
    }
  };

  const step = (refs: ApproverRef[]): StepWho => {
    const parts = refs.map(one);
    const all = [...new Set(parts.flatMap((p) => p.names))];
    const hint = parts.find((p) => p.hint)?.hint;
    const link = parts.find((p) => p.link)?.link;
    const out: StepWho = { names: all.slice(0, SHOW), more: Math.max(0, all.length - SHOW), hint, ...(link ? { link } : {}) };
    const fix = refs.find((r): r is Extract<ApproverRef, { kind: 'portal_role' }> => r.kind === 'portal_role');
    if (!all.length && fix && fix.role !== 'admin') {
      const candidates = active
        .filter((p) => p.role !== 'company_admin')
        .map((p) => ({ id: p.membershipId, name: p.name, access: p.access[fix.portal] === 'on' }))
        .sort((a, b) => Number(b.access) - Number(a.access) || a.name.localeCompare(b.name));
      out.pick = { portal: fix.portal, role: fix.role, roleName: roleName(fix.portal, fix.role), candidates };
    }
    return out;
  };

  return Object.fromEntries(flows.map((f) => [f.id, (f.who ?? []).map(step)])) as Record<string, StepWho[]>;
}

/** Someone who can be chosen to check a step, grouped by what they do. */
export type Approver = { id: string; name: string; role: string; title: string | null };

/** Everyone active, for the "who checks" dropdowns. */
export function approverList(data: PeopleData): Approver[] {
  return data.people.filter((p) => p.status === 'active').map((p) => ({ id: p.membershipId, name: p.name, role: p.role, title: p.title }));
}
