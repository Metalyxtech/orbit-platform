import { registerActionGate, registerPersonGate } from '@orbit/core/next';
import { ENDED_MESSAGE } from './messages';
import { assertWithinPlan, billingStateFor, missing } from './state';

/**
 * Once a company's free period or plan has ended, server actions are refused (the pages already
 * show the "period ended" pop-up). Paying for a plan is exempt: those actions pass `always`.
 */
export function registerSubscriptionGate() {
  registerActionGate(async (tx, ctx) => {
    let usable = true;
    try {
      usable = (await tx.transaction((sp) => billingStateFor(sp, ctx.companyId))).usable;
    } catch (err) {
      if (!missing(err)) throw err;
    }
    if (!usable) throw new Error(ENDED_MESSAGE);
  });
}

/** Portals that add people (a supervisor adding a worker to their crew) use the plan's people and seat limits. */
export function registerPersonLimitGate() {
  registerPersonGate(async (tx, ctx, who) => {
    await assertWithinPlan(tx, ctx, 'user', undefined, who.role, { noLogin: who.noLogin, fromNoLogin: who.fromNoLogin });
  });
}
