import { audit, type ActionContext } from '@orbit/core';
import { companyProfile, type Tx } from '@orbit/db';
import { readRoleNames, type RoleNames } from '@orbit/core/role-names';
import { portalModules } from './portals';

export { readRoleNames };

// Role names: the company's own name for each company role and portal role (Management shown as
// "GM", "Owner" or "Director"; Purchase admin as "Purchase head"). Only the shown name changes:
// what a role can see and approve stays the same. Reads never fail: before migration 0044 every
// company sees the standard names.

export const COMPANY_ROLES = [
  { id: 'company_admin', label: 'Company admin', detail: 'Sets up the company: people, portals, billing and settings' },
  { id: 'management', label: 'Management', detail: 'Company-wide view of every portal, reports and control (GM, owner, director)' },
  { id: 'project_manager', label: 'Project manager', detail: 'Runs projects and approves their teams' },
  { id: 'supervisor', label: 'Supervisor', detail: 'Leads a team and approves its timesheets' },
  { id: 'employee', label: 'Employee', detail: 'Enters their own time, leave and requests' },
] as const;

export type { RoleNames };
export const MAX_ROLE_NAME = 40;

/** Suggestions shown under each company role (a small company may have just an owner). */
export const SUGGESTIONS: Record<string, string[]> = {
  company_admin: ['Owner', 'Admin', 'Director'],
  management: ['GM', 'General manager', 'Owner', 'Director', 'CEO', 'Managing director'],
  project_manager: ['Project engineer', 'Site in-charge', 'Project lead'],
  supervisor: ['Foreman', 'Team lead', 'Charge hand', 'Site engineer'],
  employee: ['Staff', 'Worker', 'Technician', 'Team member'],
};

/** Shown name of a company role. */
export const companyRoleName = (names: RoleNames, role: string) => names.company[role] || COMPANY_ROLES.find((r) => r.id === role)?.label || role;

/** Shown name of a role inside a portal. */
export function portalRoleName(names: RoleNames, portal: string, role: string | null | undefined): string | null {
  if (!role) return null;
  return names.portals[portal]?.[role] || portalModules[portal]?.manifest.portalRoles?.find((r) => r.id === role)?.label || null;
}

/** Every portal role list with the company's names applied (People and portals, Role names page). */
export function portalRolesNamed(names: RoleNames, portal: string) {
  const roles = portalModules[portal]?.manifest.portalRoles;
  return roles ? roles.map((r) => ({ ...r, standard: r.label, label: names.portals[portal]?.[r.id] || r.label })) : null;
}

const clean = (v: unknown) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Company admin saves the names. A blank name, or the standard one, goes back to standard. */
export async function saveRoleNames(tx: Tx, ctx: ActionContext, raw: { company?: Record<string, string>; portals?: Record<string, Record<string, string>> }) {
  if (ctx.role !== 'company_admin') throw new Error('Only the company admin can rename roles');
  const next: RoleNames = { company: {}, portals: {} };
  const taken = new Map<string, string>();
  const put = (scope: string, standard: string, value: unknown) => {
    const name = clean(value);
    if (!name || name === standard) return null;
    if (name.length > MAX_ROLE_NAME) throw new Error(`"${name.slice(0, 20)}..." is too long. Keep role names under ${MAX_ROLE_NAME} letters.`);
    const key = `${scope}:${name.toLowerCase()}`;
    if (taken.has(key)) throw new Error(`"${name}" is used for two roles in ${scope}. Give each role its own name.`);
    taken.set(key, standard);
    return name;
  };
  for (const r of COMPANY_ROLES) {
    const n = put('the company', r.label, raw.company?.[r.id]);
    if (n) next.company[r.id] = n;
  }
  for (const [portal, mod] of Object.entries(portalModules)) {
    for (const r of mod.manifest.portalRoles ?? []) {
      const n = put(mod.manifest.name, r.label, raw.portals?.[portal]?.[r.id]);
      if (n) (next.portals[portal] ??= {})[r.id] = n;
    }
  }
  const before = await readRoleNames(tx, ctx.companyId);
  try {
    await tx.transaction((sp) =>
      sp
        .insert(companyProfile)
        .values({ companyId: ctx.companyId, roleNames: next })
        .onConflictDoUpdate({ target: companyProfile.companyId, set: { roleNames: next, updatedAt: new Date() } }),
    );
  } catch (err) {
    const code = (err as { code?: string })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
    if (code === '42703') throw new Error('Role names switch on after the latest database update.');
    throw err;
  }
  // Change history: one line per renamed role.
  const summary: string[] = [];
  for (const r of COMPANY_ROLES) {
    const a = before.company[r.id] || r.label;
    const b = next.company[r.id] || r.label;
    if (a !== b) summary.push(`${r.label}: ${a} → ${b}`);
  }
  for (const [portal, mod] of Object.entries(portalModules)) {
    for (const r of mod.manifest.portalRoles ?? []) {
      const a = before.portals[portal]?.[r.id] || r.label;
      const b = next.portals[portal]?.[r.id] || r.label;
      if (a !== b) summary.push(`${mod.manifest.name}, ${r.label}: ${a} → ${b}`);
    }
  }
  if (summary.length) await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: 'company.role_names', entity: 'company_profile', data: { summary }, requestId: ctx.requestId });
  return { changed: summary.length };
}
