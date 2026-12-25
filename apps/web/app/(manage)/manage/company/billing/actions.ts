'use server';
import { revalidatePath } from 'next/cache';
import { runAction } from '@orbit/core/next';
import { startCustomCheckout } from '@/billing/custom-checkout';
import { confirmCrewCheckout, confirmSeatsCheckout, startCrewCheckout, startSeatsCheckout } from '@/billing/extra-seats';
import { saveBuyer } from '@/billing/invoices';
import { cancelPlan, confirmCheckout, startCheckout } from '@/billing/state';

import { startCrmCheckout } from '@/crm/plan';

type In<F> = F extends (tx: never, ctx: never, input: infer I) => unknown ? I : never;

export async function startCheckoutAction(input: In<typeof startCheckout>) {
  return runAction((tx, ctx) => startCheckout(tx, ctx, input), { always: true });
}
export async function confirmCheckoutAction(input: In<typeof confirmCheckout>) {
  const res = await runAction((tx, ctx) => confirmCheckout(tx, ctx, input), { always: true });
  revalidatePath('/manage', 'layout');
  return res;
}
export async function cancelPlanAction() {
  const res = await runAction((tx, ctx) => cancelPlan(tx, ctx), { always: true });
  revalidatePath('/manage', 'layout');
  return res;
}
export async function startCustomCheckoutAction(input: In<typeof startCustomCheckout>) {
  return runAction((tx, ctx) => startCustomCheckout(tx, ctx, input), { always: true });
}
export async function startCrmCheckoutAction(input: In<typeof startCrmCheckout>) {
  return runAction((tx, ctx) => startCrmCheckout(tx, ctx, input), { always: true });
}
export async function startSeatsCheckoutAction(input: { add: number }) {
  return runAction((tx, ctx) => startSeatsCheckout(tx, ctx, input), { always: true });
}
export async function confirmSeatsCheckoutAction(input: In<typeof confirmSeatsCheckout>) {
  const res = await runAction((tx, ctx) => confirmSeatsCheckout(tx, ctx, input), { always: true });
  revalidatePath('/manage', 'layout');
  return res;
}
export async function startCrewCheckoutAction(input: { add: number }) {
  return runAction((tx, ctx) => startCrewCheckout(tx, ctx, input), { always: true });
}
export async function confirmCrewCheckoutAction(input: In<typeof confirmCrewCheckout>) {
  const res = await runAction((tx, ctx) => confirmCrewCheckout(tx, ctx, input), { always: true });
  revalidatePath('/manage', 'layout');
  return res;
}
export async function saveBuyerAction(input: In<typeof saveBuyer>) {
  return runAction((tx, ctx) => saveBuyer(tx, ctx, input), { always: true });
}
