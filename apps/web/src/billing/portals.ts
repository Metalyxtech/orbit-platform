import { and, desc, eq, inArray } from 'drizzle-orm';
import { audit, companyIndustry } from '@orbit/core';
import { billingEvents, companyPortals, type Tx } from '@orbit/db';
import { isCustomPortal } from '../portals';
import { planNameFor, planOf, portalName } from './plans';

// Fits the company's portals to the plan it just paid for. Portals outside the plan stay switched on
// but locked (needs a subscription) by the plan rule in @orbit/core/plan-portals: their pages, their
// options in other portals and people's access to them close until a plan includes them. Data is kept.
// Earlier versions switched such portals off ("paused"); those are switched back on here, and the
// plan rule locks the ones the new plan does not include.

const PAUSED = 'plan.portals_paused';

/** Portals that billing switched off under the older rule (not ones SteelConnect360 switched off). */
export async function billingPausedPortals(tx: Tx, companyId: string): Promise<string[]> {
  const [last] = await tx
    .select({ data: billingEvents.data })
    .from(billingEvents)
    .where(and(eq(billingEvents.companyId, companyId), eq(billingEvents.type, PAUSED)))
    .orderBy(desc(billingEvents.createdAt))
    .limit(1);
  return (last?.data as { portals?: string[] } | null)?.portals ?? [];
}

/**
 * `membershipId` null: Razorpay's webhook finished the checkout, not a person.
 * Returns the portals the new plan leaves locked (`paused`, as the checkout message calls them) and
 * the ones it opens again (`resumed`).
 */
export async function fitPortalsToPlan(tx: Tx, ctx: { companyId: string; membershipId: string | null; requestId?: string }, planId: string) {
  const plan = planOf(planId);
  if (!plan) return { paused: [] as string[], resumed: [] as string[] };
  const rows = await tx.select({ portal: companyPortals.portal, enabled: companyPortals.enabled }).from(companyPortals).where(eq(companyPortals.companyId, ctx.companyId));
  const wasPaused = await billingPausedPortals(tx, ctx.companyId);
  const back = rows.filter((r) => !r.enabled && wasPaused.includes(r.portal)).map((r) => r.portal);
  if (back.length) {
    await tx.update(companyPortals).set({ enabled: true }).where(and(eq(companyPortals.companyId, ctx.companyId), inArray(companyPortals.portal, back)));
    await tx.insert(billingEvents).values({ companyId: ctx.companyId, type: PAUSED, data: { portals: [], plan: planId } });
  }
  const on = [...rows.filter((r) => r.enabled).map((r) => r.portal), ...back];
  // Custom portals belong to the custom deal, never to a standard plan.
  const paused = on.filter((p) => !plan.portals.includes(p) && !isCustomPortal(p));
  const resumed = back.filter((p) => plan.portals.includes(p));
  if (paused.length || resumed.length) {
    const name = planNameFor(planId, await companyIndustry(tx, ctx.companyId)) ?? plan.name;
    await audit(tx, {
      companyId: ctx.companyId,
      actorId: ctx.membershipId,
      action: 'billing.portals',
      entity: 'company_portals',
      entityId: ctx.companyId,
      data: {
        summary: [
          ...(paused.length ? [`${paused.map(portalName).join(' and ')} locked: not in the ${name} plan (data kept)`] : []),
          ...(resumed.length ? [`${resumed.map(portalName).join(' and ')} open again with the ${name} plan`] : []),
        ],
      },
      requestId: ctx.requestId,
    });
  }
  return { paused, resumed };
}
