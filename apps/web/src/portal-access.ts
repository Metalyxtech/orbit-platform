import type { SessionContext } from '@orbit/core';
import { legacyPortal, readMemberPortals } from '@orbit/core';
import { companyPortalsByPlan } from '@orbit/core/plan-portals';
import type { Tx } from '@orbit/db';
import { portalModules } from './portals';

/** Portals everyone in the company uses once the company has them (HR self-service: leave, own record). */
export const EVERYONE_PORTALS = ['hr'];

/**
 * Portals this person may open: switched on for the company and, unless they are an admin or
 * management, active for them. People without portal rows (joined earlier) get every portal on.
 */
export async function accessiblePortals(tx: Tx, ctx: SessionContext): Promise<string[]> {
  // Switched on and in the paid plan (every portal switched on during the free period).
  const enabled = (await companyPortalsByPlan(tx, ctx.companyId)).open.filter((p) => portalModules[p]);
  if (ctx.role === 'company_admin' || ctx.role === 'management') return enabled;
  const mine = await readMemberPortals(tx, [ctx.membershipId]);
  if (mine.length === 0) return enabled.filter((p) => legacyPortal(p) || EVERYONE_PORTALS.includes(p));
  return enabled.filter((p) => EVERYONE_PORTALS.includes(p) || mine.some((m) => m.portal === p && m.status === 'active'));
}

/** Portals switched on for the company that its paid plan does not include (they need a subscription). */
export async function lockedPortals(tx: Tx, companyId: string): Promise<string[]> {
  return (await companyPortalsByPlan(tx, companyId)).locked.filter((p) => portalModules[p]);
}
