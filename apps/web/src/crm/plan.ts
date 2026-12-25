import { count, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { ActionContext } from '@orbit/core';
import { companySubscriptions, crmPortals, type Tx } from '@orbit/db';
import { DEFAULT_PICK, knownSites, MAX_PEOPLE, MAX_SITES, planChange, planLabel, PROPERTY_SITES, quote, type PayCycle } from '@orbit/portal-crm/packages';
import { listMarket, marketFor } from '@orbit/portal-crm/market';
import { credits } from '@orbit/portal-crm/server';
import { saveBillingSettings } from '../billing/admin';
import { razorpayCustomPlan } from '../billing/custom-checkout';
import { chargeMinor, withGst, type Currency } from '../billing/plans';
import * as rz from '../billing/razorpay';
import { billingState, type BillingState } from '../billing/state';
import { recordCheckout, switchTiming } from '../billing/switch';
import { getCustomPlan } from '../custom/plan';
import { crmPlanOf, startPrice, whenReady, writeCrmPlan, type CrmChange } from './limits';

/**
 * A new CRM company: the people and property sites it chose become its plan, paid under Plan and
 * billing. The manufacturing plans stay hidden. Outside India and the UAE SteelConnect360 sets the price.
 */
export async function startCrmPlan(tx: Tx, companyId: string, o: { currency: Currency; trialDays: number; people?: unknown; sites?: unknown }) {
  const people = Math.min(MAX_PEOPLE, Math.floor(Number(o.people))) || DEFAULT_PICK.people;
  const sites = knownSites(String(o.sites ?? '').split('.'), marketFor(o.currency).id);
  await saveBillingSettings(tx, companyId, { currency: o.currency, showPlans: false, trialDays: o.trialDays });
  await writeCrmPlan(tx, companyId, { people: Math.max(1, people), sites: sites.length }, startPrice(o.currency));
  if (sites.length) await whenReady(tx, undefined, async (sp) => void (await sp.insert(crmPortals).values(sites.map((id) => ({ companyId, site: id, name: PROPERTY_SITES.find((s) => s.id === id)!.name }))).onConflictDoNothing()));
}

const addMonths = (d: Date, n: number) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + n);
  // 31 January plus a month is the end of February, not 3 March.
  if (x.getUTCDate() !== d.getUTCDate()) x.setUTCDate(0);
  return x;
};

/** What is left, before tax, of the period already paid for (0: nothing paid yet). */
export function unusedValue(o: { paid: { amount: number; from: string; until: string } | null; rzStatus: string | null; cycle: string | null; price: number | null; periodEnd: string | null }, now = Date.now()) {
  const left = (amount: number, from: number, until: number) => (until <= now || until <= from ? 0 : Math.floor((amount * Math.min(1, (until - now) / (until - from)))));
  if (o.paid) return left(o.paid.amount, new Date(o.paid.from).getTime(), new Date(o.paid.until).getTime());
  // "authenticated": the card is approved but the first charge is still to come.
  if (o.rzStatus !== 'active' || !o.price || !o.periodEnd) return 0;
  const end = new Date(o.periodEnd);
  return left(o.price, addMonths(end, o.cycle === 'yearly' ? -12 : -1).getTime(), end.getTime());
}

/** Plan and billing for a CRM company: its size today, what it uses, and the credit for a change. */
export async function crmBilling(tx: Tx, companyId: string, state: BillingState) {
  if (state.companyType !== 'realestate') return null;
  const deal = await getCustomPlan(tx, companyId);
  const plan = await crmPlanOf(tx, companyId, deal);
  const [{ n }] = await whenReady(tx, [{ n: 0 }], (sp) => sp.select({ n: count() }).from(crmPortals).where(eq(crmPortals.companyId, companyId)));
  const market = marketFor(state.currency).id;
  const q = quote(plan.current.people, plan.current.sites, market);
  const live = state.status === 'active' && state.plan === 'custom';
  const cycle: PayCycle | null = live && (state.cycle as string) === 'monthly' ? 'monthly' : live ? 'yearly' : null;
  return {
    selfServe: plan.selfServe && plan.ready && !!listMarket(state.currency),
    market, currency: state.currency as Currency,
    ...plan.current, label: planLabel(q), monthly: q.monthly, yearly: q.yearly, cycle, usedPeople: state.usage.users, usedSites: n,
    messages: await credits.creditUse(tx, companyId),
    upcoming: plan.upcoming ? { label: planLabel(plan.upcoming), from: plan.upcoming.from } : null,
    credit: live ? unusedValue({ paid: plan.paid, rzStatus: state.razorpayStatus, cycle, price: cycle ? q[cycle] : null, periodEnd: state.currentPeriodEnd }) : 0,
  };
}
export type CrmBilling = NonNullable<Awaited<ReturnType<typeof crmBilling>>>;

const input = z.object({ people: z.number().int().min(1).max(MAX_PEOPLE), sites: z.number().int().min(0).max(MAX_SITES), cycle: z.enum(['monthly', 'yearly']) });

/**
 * Subscribes to, or changes, a CRM plan of any size. Nothing changes until Razorpay confirms: more
 * people or sites are paid now (less the unused days) and count at once; fewer start when the paid
 * period ends.
 */
export async function startCrmCheckout(tx: Tx, ctx: ActionContext, raw: z.input<typeof input>) {
  if (ctx.role !== 'company_admin') throw new Error('Only the company admin can manage the subscription');
  const v = input.parse(raw);
  const state = await billingState(tx, ctx);
  const now = await crmBilling(tx, ctx.companyId, state);
  if (!now?.selfServe) throw new Error('Your plan is arranged by the SteelConnect360 team. Contact SteelConnect360 to change it.');
  const cur = now.currency;
  const q = quote(v.people, v.sites, now.market);
  if (q.people < now.usedPeople) throw new Error(`${now.usedPeople} people use the CRM today. Choose at least ${now.usedPeople}, or remove people first.`);
  if (q.sites !== null && q.sites < now.usedSites) throw new Error(`You have ${now.usedSites} property sites. Choose at least ${now.usedSites}, or remove one first.`);
  if (now.upcoming) throw new Error('A change to your plan is already booked. Contact SteelConnect360 to change it again before it starts.');
  if (now.cycle === v.cycle && q.people === now.people && q.sites === now.sites && !state.cancelAtPeriodEnd) throw new Error('You are already on this plan.');

  const change = planChange(now, q, v.cycle, now.credit);
  if (change.kind === 'blocked') throw new Error('You have already paid for the year. To add people or sites now, choose yearly.');
  const label = planLabel(q);
  const rzPlan = await razorpayCustomPlan(tx, ctx.companyId, v.cycle, cur, chargeMinor(q[v.cycle], cur), label);
  const timing = await switchTiming(tx, ctx.companyId, state);
  const [sub] = await tx.select({ status: companySubscriptions.status }).from(companySubscriptions).where(eq(companySubscriptions.companyId, ctx.companyId));
  const today = new Date();
  const until = addMonths(today, v.cycle === 'yearly' ? 12 : 1);
  // The old subscription may run out by itself only if it is being charged and the new one starts after it.
  const paidUntil = change.kind === 'later' ? (state.currentPeriodEnd ?? timing.paidUntil) : null;
  const cancelNow = change.kind !== 'later' || sub?.status !== 'active';
  const startAt = change.kind === 'now' ? Math.floor(until.getTime() / 1000) : paidUntil ? Math.floor(new Date(paidUntil).getTime() / 1000) : timing.startAt;
  const created = await rz.createSubscription({
    planId: rzPlan,
    totalCount: v.cycle === 'yearly' ? 10 : 120,
    notes: { company_id: ctx.companyId, company: ctx.companyName, plan: 'custom', cycle: v.cycle, currency: cur },
    startAt,
    addons: change.kind === 'now' ? [{ name: `${label}: first ${v.cycle === 'yearly' ? 'year' : 'month'}${now.credit ? ' after credit' : ''}`, amount: chargeMinor(change.pay, cur), currency: cur }] : undefined,
  });
  const crm: CrmChange = {
    people: q.people, sites: q.sites,
    ...(change.kind === 'later' && paidUntil ? { from: paidUntil } : {}),
    ...(change.kind === 'now' ? { paid: { amount: q[v.cycle], from: today.toISOString(), until: until.toISOString() } } : {}),
  };
  await recordCheckout(tx, ctx.companyId, created.id, chargeMinor(change.pay, cur), { plan: 'custom', cycle: v.cycle, currency: cur, replaces: timing.replaces, cancelNow, crm });
  return { subscriptionId: created.id, keyId: await rz.publicKeyId(), planName: label, amount: withGst(change.pay, cur), currency: cur, cycle: v.cycle === 'yearly' ? 'Yearly' : 'Monthly', email: ctx.email, name: ctx.name, paidUntil };
}
