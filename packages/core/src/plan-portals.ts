import { and, eq } from 'drizzle-orm';
import { companyPortals, companySubscriptions, type Tx } from '@orbit/db';

// Which portals a company's paid plan includes, and so which portals (and the options that link one
// portal to another) are open. The one place this is decided: the app's plan catalogue
// (apps/web/src/billing/plans.ts) reads its portal lists from here.
//
// During the free period every portal the company has switched on is open. On a paid plan only the
// plan's portals are; the others stay switched on in Company portals but locked ("needs a
// subscription") until the plan includes them. Custom deals keep every portal SteelConnect360 set up.

import { SINGLE_PORTALS, planPortals } from './plan-bundles';

export { BUNDLE_PORTALS, SINGLE_PORTALS, mixBundlePortals, planPortals } from './plan-bundles';

const DAY = 864e5;
/** Razorpay statuses of a subscription that is paid for. */
const PAID = ['active', 'authenticated'];

/**
 * The portals the company's paid plan includes, or null while no paid plan limits them (free
 * period, a checkout not finished yet, a custom deal). Follows the same rules as Plan and billing:
 * paid (up to 3 days past the period end), a payment being retried, or cancelled but still paid up.
 */
export async function subscribedPortals(tx: Tx, companyId: string): Promise<string[] | null> {
  const [sub] = await tx
    .select({ plan: companySubscriptions.plan, status: companySubscriptions.status, periodEnd: companySubscriptions.currentPeriodEnd })
    .from(companySubscriptions)
    .where(eq(companySubscriptions.companyId, companyId));
  if (!sub) return null;
  const now = Date.now();
  const end = sub.periodEnd?.getTime() ?? null;
  const onPlan =
    (PAID.includes(sub.status) && (end === null || end > now - 3 * DAY)) || sub.status === 'pending' || sub.status === 'halted' || (sub.status === 'cancelled' && end !== null && end > now);
  return onPlan ? planPortals(sub.plan) : null;
}

/** A paid plan limits only portals sold in plans: a custom portal belongs to its own deal. */
const outsidePlan = (plan: string[] | null, portal: string) => plan !== null && SINGLE_PORTALS.includes(portal) && !plan.includes(portal);

/** True when the portal is in the company's plan (always, while no paid plan limits portals). */
export async function portalInPlan(tx: Tx, companyId: string, portal: string) {
  return !outsidePlan(await subscribedPortals(tx, companyId), portal);
}

/**
 * True when the company can use this portal now: switched on in Company portals and part of the
 * plan. Every check of "does the company use Purchase / Quality / Sales / Production" goes here,
 * so options that link portals follow the plan too.
 */
export async function companyPortalOn(tx: Tx, companyId: string, portal: string) {
  const [r] = await tx
    .select({ enabled: companyPortals.enabled })
    .from(companyPortals)
    .where(and(eq(companyPortals.companyId, companyId), eq(companyPortals.portal, portal)));
  return r?.enabled === true && (await portalInPlan(tx, companyId, portal));
}

/** Portals switched on for the company, split into open (in the plan) and locked (needs a subscription). */
export async function companyPortalsByPlan(tx: Tx, companyId: string) {
  const on = await tx
    .select({ portal: companyPortals.portal })
    .from(companyPortals)
    .where(and(eq(companyPortals.companyId, companyId), eq(companyPortals.enabled, true)));
  const plan = await subscribedPortals(tx, companyId);
  const enabled = on.map((r) => r.portal);
  return {
    open: enabled.filter((p) => !outsidePlan(plan, p)),
    locked: enabled.filter((p) => outsidePlan(plan, p)),
    /** The plan's portals, or null in the free period. */
    plan,
  };
}
