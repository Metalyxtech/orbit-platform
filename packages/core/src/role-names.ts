import { eq } from 'drizzle-orm';
import { companyProfile, type Tx } from '@orbit/db';

// The company's own names for roles (Company admin > Role names), readable by the app and every
// portal. Only the shown name changes; permissions stay with the role id. Before migration 0044
// every company sees the standard names.

export type RoleNames = { company: Record<string, string>; portals: Record<string, Record<string, string>> };
export const NO_ROLE_NAMES: RoleNames = { company: {}, portals: {} };

const missing = (err: unknown) => {
  const code = (err as { code?: string })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
  return code === '42P01' || code === '42703';
};

export async function readRoleNames(tx: Tx, companyId: string): Promise<RoleNames> {
  try {
    const [row] = await tx.transaction((sp) => sp.select({ names: companyProfile.roleNames }).from(companyProfile).where(eq(companyProfile.companyId, companyId)));
    const n = row?.names ?? {};
    return { company: n.company ?? {}, portals: n.portals ?? {} };
  } catch (err) {
    if (missing(err)) return NO_ROLE_NAMES;
    throw err;
  }
}

/**
 * A portal's role label function with the company's names on top:
 * `const label = roleNamer(names, 'procurement', roleLabel); label('admin') // "Purchase head"`.
 */
export const roleNamer =
  (names: RoleNames, portal: string, standard: (id: string) => string) =>
  (id: string): string =>
    names.portals[portal]?.[id] || standard(id);

/** Loads the names and returns the portal's label function in one step (server code with a tx). */
export async function portalRoleLabels(tx: Tx, companyId: string, portal: string, standard: (id: string) => string) {
  return roleNamer(await readRoleNames(tx, companyId), portal, standard);
}
