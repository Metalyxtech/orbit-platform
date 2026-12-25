import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit, companyIndustry, type ActionContext, type SessionContext } from '@orbit/core';
import { billingEvents, companies, companyBilling, companyPortals, companySubscriptions, memberships, type Tx } from '@orbit/db';
import { BILLING_LAUNCH, CYCLES, crewQuote, isBundle, withGst, TRIAL_DAYS, TRIAL_LIMITS, SEPARATE_PORTALS, asCurrency, cycleOf, planId, planNameFor, planOf, portalName, priceFor, type Bundle, type Currency, type Cycle } from './plans';
import { endCrewAddons, endSeatAddons, headcount, readCrew, readSeats, seatPlanId, seatsTaken, writeMainCrew, writeMainSeats } from './seats';
import { fitPortalsToPlan } from './portals';
import { crmPlanOf, writeCrmPlan } from '../crm/limits';
import { getCustomPlan } from '../custom/plan';
import { markCreditUsed } from '../custom/plan';
import * as rz from './razorpay';
import { completeSwitch, pendingCheckout, recordCheckout, switchTiming, type PendingCheckout } from './switch';

const pgCode = (err: unknown) => (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
/** Migrations 0011/0012 not run yet: every company is on the free trial. */
export const missing = (err: unknown) => pgCode(err) === '42P01' || /relation "(company_subscriptions|company_billing|billing_\w+)" does not exist/.test(String(err));

const DAY = 864e5;
const PAID = ['active', 'authenticated'];

export type BillingStatus = 'trial' | 'trial_ended' | 'active' | 'past_due' | 'cancelled' | 'pending_payment';

/** SteelConnect360's billing settings for a company: currency, plans released or hidden, trial length. */
export async function billingSettings(tx: Tx, companyId: string): Promise<{ currency: Currency; showPlans: boolean; trialDays: number }> {
  const [row] = await tx.select().from(companyBilling).where(eq(companyBilling.companyId, companyId));
  return { currency: asCurrency(row?.currency), showPlans: row?.showPlans ?? true, trialDays: row?.trialDays ?? TRIAL_DAYS };
}

/** The company's plan, status, limits and usage (migrations 0011 and 0012 have run everywhere). */
export async function billingState(tx: Tx, ctx: Pick<SessionContext, 'companyId'>) {
  return billingStateFor(tx, ctx.companyId);
}

export async function billingStateFor(tx: Tx, companyId: string) {
  const [company] = await tx.select({ createdAt: companies.createdAt }).from(companies).where(eq(companies.id, companyId));
  const [sub] = await tx.select().from(companySubscriptions).where(eq(companySubscriptions.companyId, companyId));
  const settings = await billingSettings(tx, companyId);
  const now = Date.now();
  const trialStart = Math.max((company?.createdAt ?? new Date()).getTime(), new Date(BILLING_LAUNCH).getTime());
  const trialEnds = sub?.trialEndsAt ?? new Date(trialStart + settings.trialDays * DAY);
  const periodEnd = sub?.currentPeriodEnd ?? null;
  const plan = sub ? planOf(sub.plan) : undefined;
  // Machining, moulding and press tool shops see the Production suite; everyone else the Manufacturing suite.
  const companyType = await companyIndustry(tx, companyId);
  let status: BillingStatus;
  if (sub && PAID.includes(sub.status) && (!periodEnd || periodEnd.getTime() > now - 3 * DAY)) status = 'active';
  else if (sub && (sub.status === 'pending' || sub.status === 'halted')) status = 'past_due';
  else if (sub && sub.status === 'cancelled' && periodEnd && periodEnd.getTime() > now) status = 'active';
  else if (sub && sub.status === 'created') status = trialEnds.getTime() > now ? 'trial' : 'pending_payment';
  else if (sub && (sub.status === 'cancelled' || sub.status === 'completed')) status = 'cancelled';
  else status = trialEnds.getTime() > now ? 'trial' : 'trial_ended';
  const onPlan = status === 'active' || status === 'past_due';
  const enabled = await tx.select({ p: companyPortals.portal }).from(companyPortals).where(and(eq(companyPortals.companyId, companyId), eq(companyPortals.enabled, true)));
  const portals = enabled.map((p) => p.p);
  // A custom deal (plan "custom"): its own name and people limit; every portal SteelConnect360 switched on.
  const custom = sub?.plan === 'custom' || companyType === 'realestate' ? await getCustomPlan(tx, companyId) : null;
  const crm = companyType === 'realestate' && !plan ? await crmPlanOf(tx, companyId, custom, now) : null;
  const limits =
    // A CRM company: its package's people, and the CRM alone (the manufacturing portals are not part of it).
    crm
      ? { users: crm.current.people, portals: [...new Set([...SEPARATE_PORTALS, ...portals])] }
      : onPlan && plan
      ? { users: plan.users, portals: plan.portals }
      : onPlan && sub?.plan === 'custom'
        ? { users: custom?.maxUsers ?? 100_000, portals: [...new Set([...TRIAL_LIMITS.portals, ...portals])] }
        : TRIAL_LIMITS;
  // People, and on a per-user plan the seats paid for (main subscription plus extra seats bought later).
  const people = await headcount(tx, companyId);
  const bought = plan?.perUser ? await readSeats(tx, companyId) : { main: null, extra: 0, addons: [] };
  const seats = plan?.perUser ? (bought.main ?? people.billable) + bought.extra : null;
  // Crew places (workers without a login) are bought as their own number next to the seats.
  const crewBought = plan?.perUser ? await readCrew(tx, companyId) : { main: null, extra: 0, addons: [] };
  const crewPlaces = plan?.perUser ? (crewBought.main ?? 0) + crewBought.extra : null;
  const cycle = (sub?.cycle as Cycle | undefined) ?? null;
  return {
    status,
    currency: settings.currency,
    companyType,
    showPlans: settings.showPlans,
    trialDays: settings.trialDays,
    plan: plan?.id ?? (sub?.plan === 'custom' ? 'custom' : null),
    planName: (plan && planNameFor(plan.id, companyType)) ?? (sub?.plan === 'custom' ? (custom?.label ?? 'Custom plan') : null),
    bundle: plan?.bundle ?? null,
    tier: plan?.tier ?? null,
    perUser: plan?.perUser ?? false,
    /** Seats paid for (per-user plans): the main subscription's plus extra seats bought later. */
    seats,
    /** Of those, bought later as extra-seat subscriptions. */
    extraSeats: bought.extra,
    /** Seats taken: active people less up to 2 free management viewers. */
    seatsUsed: people.used,
    /** Smallest number of seats that fits today's people (never below the minimum). */
    billable: people.billable,
    managementPeople: people.management,
    /** People who sign in (they take seats), and workers without a login (they take crew places). */
    loginPeople: people.login,
    crewPeople: people.crew,
    /** Crew places paid for (per-user plans): the main subscription's plus those bought later. */
    crewPlaces,
    extraCrew: crewBought.extra,
    /** What the current standard plan charges each cycle, extra seats included (null: trial or custom plan). */
    price: plan && cycle ? roundMoneyTotal(priceFor(plan.bundle, plan.tier, cycle, settings.currency, seats ?? undefined), crewQuote(crewPlaces ?? 0, cycle, settings.currency).total) : null,
    cycle,
    razorpayStatus: sub?.status ?? null,
    trialEndsAt: trialEnds.toISOString(),
    trialDaysLeft: Math.max(0, Math.ceil((trialEnds.getTime() - now) / DAY)),
    currentPeriodEnd: periodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
    limits,
    usage: { users: people.active, portals },
    /** Can the company keep adding people and portals? */
    usable: status === 'trial' || status === 'active' || status === 'past_due',
  };
}
export type BillingState = Awaited<ReturnType<typeof billingState>>;

/** After someone leaves: how many seats are free to fill (empty when not on a per-user plan). */
export async function seatNote(tx: Tx, companyId: string) {
  try {
    const s = await tx.transaction((sp) => billingStateFor(sp, companyId));
    if (!s.perUser || s.seats === null || !(s.status === 'active' || s.status === 'past_due')) return '';
    const free = Math.max(0, s.seats - s.seatsUsed);
    return `${free} of ${s.seats} seats ${free === 1 ? 'is' : 'are'} free: add someone in their place at no extra cost.`;
  } catch {
    return '';
  }
}

/** The message shown when every crew place is taken. */
export const CREW_FULL = 'Buy crew places in Plan and billing (each worker without a login needs one).';

/** The message shown when every seat is taken. */
export const SEATS_FULL = 'Buy more seats in Plan and billing, or remove someone to free a seat.';

/**
 * Throws when adding one more person (with company role `role`), or a portal outside the plan, is
 * not allowed. On a per-user plan the person needs a free seat, unless they are one of the free
 * management viewers.
 */
export async function assertWithinPlan(
  tx: Tx,
  ctx: SessionContext,
  what: 'user' | 'portal',
  portal?: string,
  role?: string,
  /** noLogin: the new person is a worker without a login. fromNoLogin: a worker without a login is given one. */
  kind: { noLogin?: boolean; fromNoLogin?: boolean } = {},
) {
  const s = await billingState(tx, ctx);
  if (!s.usable) throw new Error('Your SteelConnect360 plan has ended. Choose a plan in Plan and billing to keep adding people and portals.');
  if (what === 'user' && s.perUser && s.seats !== null && (s.status === 'active' || s.status === 'past_due')) {
    if (kind.noLogin) {
      // A worker without a login takes a crew place, not a seat.
      const places = s.crewPlaces ?? 0;
      if (s.crewPeople + 1 > places) throw new Error(places ? `All ${places} crew places are in use. ${CREW_FULL}` : `Your plan has no crew places yet. ${CREW_FULL}`);
    } else {
      // Giving a worker a login moves them from a crew place to a seat.
      const after = seatsTaken(s.loginPeople + 1, s.managementPeople + (role === 'management' ? 1 : 0));
      if (after > s.seats) throw new Error(`All ${s.seats} seats are in use. ${SEATS_FULL}`);
    }
  }
  // Giving a worker a login adds no one, so the people limit does not apply.
  if (what === 'user' && !kind.fromNoLogin && s.usage.users >= s.limits.users) throw new Error(`Your plan includes ${s.limits.users} people. Upgrade in Plan and billing to add more.`);
  if (what === 'portal' && portal && !s.limits.portals.includes(portal)) {
    throw new Error(`Your ${s.planName ?? ''} plan does not include this portal. Switch to a plan with it in Plan and billing.`);
  }
}

/** Plan price plus crew places, kept to whole cents or rupees. */
const roundMoneyTotal = (a: number, b: number) => Math.round((a + b) * 100) / 100;

/** True once migration 0042 (crew places) has run. */
async function crewReady(tx: Tx, companyId: string) {
  try {
    await tx.transaction((sp) => sp.execute(sql`select 1 from subscription_crew where company_id = ${companyId} limit 1`));
    return true;
  } catch {
    return false;
  }
}

const requireAdmin = (ctx: SessionContext) => {
  if (ctx.role !== 'company_admin') throw new Error('Only the company admin can manage the subscription');
};

const startInput = z.object({
  /** A fixed bundle, or the company's own mix of portals ("mix-quality-sales"). */
  bundle: z.string().max(120).refine(isBundle, 'Choose a plan').transform((b) => b as Bundle),
  cycle: z.enum(CYCLES.map((c) => c.id) as [Cycle, ...Cycle[]]),
  /** Seats to buy; at least the people in the company today (no other minimum). */
  seats: z.number().int().min(0).max(100_000).optional(),
  /** Crew places to buy (workers without a login); at least the crew in the company today. */
  crew: z.number().int().min(0).max(100_000).optional(),
});

/**
 * Creates the Razorpay subscription for a per-user plan and its number of seats; the browser then
 * opens Razorpay Checkout with its id.
 */
export async function startCheckout(tx: Tx, ctx: ActionContext, raw: z.input<typeof startInput>) {
  requireAdmin(ctx);
  const input = startInput.parse(raw);
  const state = await billingState(tx, ctx);
  if (!state.showPlans) throw new Error('Your plan is arranged by the SteelConnect360 team. Contact SteelConnect360 to change it.');
  const currency = state.currency;
  const id = planId(input.bundle, 'users');
  const plan = planOf(id)!;
  const { billable, crew: crewNow } = await headcount(tx, ctx.companyId);
  const seats = input.seats ?? Math.max(billable, state.seats ?? billable);
  const crew = input.crew ?? Math.max(crewNow, state.crewPlaces ?? crewNow);
  if (seats < billable) throw new Error(`${billable} ${billable === 1 ? 'person uses' : 'people use'} SteelConnect360 today: choose at least ${billable} seats, or remove people first.`);
  if (crew < crewNow) throw new Error(`You have ${crewNow} crew members today: choose at least ${crewNow} crew places, or remove crew members first.`);
  if (seats + crew === 0) throw new Error('Choose at least one seat or crew place.');
  // A plan without a portal the company uses is allowed: that portal is paused once payment is confirmed.
  if (state.status === 'active' && !state.cancelAtPeriodEnd && state.plan === id && state.cycle === input.cycle && state.seats === seats && (state.crewPlaces ?? 0) === crew) {
    throw new Error('You are already on this plan.');
  }
  if (crew > 0 && !(await crewReady(tx, ctx.companyId))) throw new Error('Crew places switch on after the latest database update. Ask SteelConnect360, or choose 0 crew places for now.');
  const rzPlan = await seatPlanId(tx, input.bundle, seats, input.cycle, currency, crew);
  // First charge after the trial or after the period already paid for; the current plan is untouched until payment.
  const { startAt, paidUntil, replaces } = await switchTiming(tx, ctx.companyId, state);
  const sub = await rz.createSubscription({
    planId: rzPlan,
    totalCount: cycleOf(input.cycle).rz.totalCount,
    notes: { company_id: ctx.companyId, company: ctx.companyName, plan: id, cycle: input.cycle, currency },
    startAt,
  });
  // What Razorpay charges each cycle: the plan, crew places, and 18% GST for Indian clients.
  const amount = withGst(roundMoneyTotal(priceFor(input.bundle, 'users', input.cycle, currency, seats), crewQuote(crew, input.cycle, currency).total), currency);
  await recordCheckout(tx, ctx.companyId, sub.id, Math.round(amount * 100), { plan: id, cycle: input.cycle, currency, replaces, seats, crew });
  return { subscriptionId: sub.id, keyId: await rz.publicKeyId(), planName: `${planNameFor(id, state.companyType) ?? plan.name}, ${seats} seats${crew ? `, ${crew} crew` : ''}`, amount, currency, cycle: cycleOf(input.cycle).label, email: ctx.email, name: ctx.name, paidUntil };
}

const confirmInput = z.object({ paymentId: z.string().min(5).max(80), subscriptionId: z.string().min(5).max(80), signature: z.string().min(10).max(200) });

/** Checkout returned: verify the signature, then read the subscription from Razorpay. */
export async function confirmCheckout(tx: Tx, ctx: ActionContext, raw: z.input<typeof confirmInput>) {
  requireAdmin(ctx);
  const input = confirmInput.parse(raw);
  const sub = await pendingCheckout(tx, ctx.companyId, input.subscriptionId);
  if (!sub) throw new Error('This payment is not for your company');
  if (!(await rz.verifyCheckoutSignature(input.paymentId, input.subscriptionId, input.signature))) throw new Error('The payment could not be verified. Nothing was charged twice; contact SteelConnect360 if money left your account.');
  const live = await rz.fetchSubscription(input.subscriptionId);
  const fit = await finishCheckout(tx, ctx, input.subscriptionId, sub, live, input.paymentId);
  return { status: live.status, paused: fit.paused.map(portalName), resumed: fit.resumed.map(portalName) };
}

/** Who finished a checkout: the company admin in the browser, or Razorpay's webhook (no person). */
export type BillingActor = { companyId: string; membershipId: string | null; requestId?: string };

async function checkoutDone(tx: Tx, companyId: string, subId: string) {
  const [e] = await tx
    .select({ id: billingEvents.id })
    .from(billingEvents)
    .where(and(eq(billingEvents.companyId, companyId), eq(billingEvents.type, 'checkout.completed'), sql`${billingEvents.data}->>'subscription' = ${subId}`))
    .limit(1);
  return !!e;
}

/**
 * A paid checkout becomes the company's plan: the subscription is switched, seats written, and
 * portals outside the plan paused. Runs once per subscription, whichever arrives first: the
 * browser coming back from Razorpay, or Razorpay's webhook (the customer closed the window).
 */
async function finishCheckout(tx: Tx, actor: BillingActor, subId: string, sub: PendingCheckout, live: rz.RzSubscription, paymentId: string) {
  if (await checkoutDone(tx, actor.companyId, subId)) {
    await applyRazorpay(tx, actor.companyId, live);
    return { paused: [] as string[], resumed: [] as string[] };
  }
  const state = await billingStateFor(tx, actor.companyId);
  await completeSwitch(tx, actor, subId, sub, new Date(state.trialEndsAt));
  await applyRazorpay(tx, actor.companyId, live);
  // Per-user plan: the new subscription pays for all the seats, so extra-seat subscriptions bought
  // on the old plan stop when their paid period ends.
  if (sub.seats) {
    await writeMainSeats(tx, actor.companyId, sub.seats);
    await endSeatAddons(tx, actor.companyId);
    // The new plan also pays for its crew places; crew places bought on the old plan stop too.
    await writeMainCrew(tx, actor.companyId, sub.crew ?? 0);
    await endCrewAddons(tx, actor.companyId);
  }
  if (sub.credit) await markCreditUsed(tx, actor.companyId);
  if (sub.crm) await writeCrmPlan(tx, actor.companyId, sub.crm);
  const fit = await fitPortalsToPlan(tx, actor, sub.plan);
  await tx.insert(billingEvents).values({ companyId: actor.companyId, type: 'checkout.completed', razorpayId: paymentId, data: { subscription: subId } });
  await audit(tx, { companyId: actor.companyId, actorId: actor.membershipId, action: 'billing.subscribe', entity: 'company_subscriptions', entityId: actor.companyId, data: { summary: [`Subscribed to ${planNameFor(sub.plan, state.companyType) ?? 'the custom plan'} (${sub.plan === 'custom' ? sub.cycle : cycleOf(sub.cycle).label})`] }, requestId: actor.requestId });
  return fit;
}

/**
 * Webhook: a subscription the company started a checkout for is now paid or authorised, but the
 * browser never came back (window closed, network dropped). Finish the checkout here, so the
 * company gets the plan it paid for and only that plan's portals.
 */
export async function adoptPaidCheckout(tx: Tx, companyId: string, live: rz.RzSubscription, paymentId: string | null) {
  if (live.status !== 'active' && live.status !== 'authenticated') return false;
  const pending = await pendingCheckout(tx, companyId, live.id);
  if (!pending) return false;
  await finishCheckout(tx, { companyId, membershipId: null }, live.id, pending, live, paymentId ?? live.id);
  return true;
}

/** Stores what Razorpay says about the subscription (checkout return and webhooks). */
export async function applyRazorpay(tx: Tx, companyId: string, live: rz.RzSubscription) {
  await tx
    .update(companySubscriptions)
    .set({
      status: live.status,
      currentPeriodEnd: live.current_end ? new Date(live.current_end * 1000) : live.charge_at ? new Date(live.charge_at * 1000) : null,
      updatedAt: new Date(),
    })
    .where(and(eq(companySubscriptions.companyId, companyId), eq(companySubscriptions.razorpaySubscriptionId, live.id)));
}

export async function cancelPlan(tx: Tx, ctx: ActionContext) {
  requireAdmin(ctx);
  const [sub] = await tx.select().from(companySubscriptions).where(eq(companySubscriptions.companyId, ctx.companyId));
  if (!sub?.razorpaySubscriptionId || !PAID.includes(sub.status)) throw new Error('There is no active subscription to cancel');
  if (sub.plan === 'custom' && sub.cycle === 'yearly_monthly') {
    throw new Error('Your plan is a 12-month term paid monthly. It ends by itself after the 12th payment; contact SteelConnect360 to end it early.');
  }
  const live = await rz.cancelSubscription(sub.razorpaySubscriptionId, true);
  await tx.update(companySubscriptions).set({ cancelAtPeriodEnd: true, status: live.status === 'cancelled' ? 'cancelled' : sub.status, updatedAt: new Date() }).where(eq(companySubscriptions.companyId, ctx.companyId));
  // Extra seats stop with the plan; they count until Razorpay reports them ended.
  await endSeatAddons(tx, ctx.companyId, false);
  await endCrewAddons(tx, ctx.companyId, false);
  await tx.insert(billingEvents).values({ companyId: ctx.companyId, type: 'subscription.cancel_requested', razorpayId: sub.razorpaySubscriptionId });
  await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: 'billing.cancel', entity: 'company_subscriptions', entityId: ctx.companyId, data: { summary: ['Subscription set to end at the end of the paid period'] }, requestId: ctx.requestId });
  return { ok: true as const };
}

export async function billingHistory(tx: Tx, ctx: SessionContext) {
  requireAdmin(ctx);
  return tx.select().from(billingEvents).where(eq(billingEvents.companyId, ctx.companyId)).orderBy(desc(billingEvents.createdAt)).limit(50);
}
