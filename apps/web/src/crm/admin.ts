import { count, eq } from 'drizzle-orm';
import { z } from 'zod';
import { crmPortals, customPlans, type Tx } from '@orbit/db';
import { listMarket, marketFor } from '@orbit/portal-crm/market';
import { platform } from '@orbit/portal-crm/server';
import { MAX_PEOPLE, MAX_SITES, planLabel, quote } from '@orbit/portal-crm/packages';
import type { Currency } from '../billing/plans';
import { billingStateFor } from '../billing/state';
import { getCustomPlan } from '../custom/plan';
import { crmPlanOf, startPrice, whenReady, writeCrmPlan } from './limits';

// Super Admin's side of a CRM client's plan: its size, and the listed price or one agreed with the client.

/** The plan as the set-up form shows it. */
export async function crmPlanForAdmin(tx: Tx, companyId: string) {
  const state = await billingStateFor(tx, companyId);
  const deal = await getCustomPlan(tx, companyId);
  const plan = await crmPlanOf(tx, companyId, deal);
  const [{ n }] = await whenReady(tx, [{ n: 0 }], (sp) => sp.select({ n: count() }).from(crmPortals).where(eq(crmPortals.companyId, companyId)));
  return {
    ...plan.current,
    label: planLabel(plan.current),
    currency: state.currency as Currency,
    /** Whose listed prices apply; null where a price is agreed. */
    listMarket: listMarket(state.currency),
    /** On the listed price, so the client can change its plan itself. */
    listed: plan.selfServe && !!listMarket(state.currency),
    monthly: deal?.monthlyPrice ?? null,
    yearly: deal?.yearlyPrice ?? null,
    note: deal?.note ?? '',
    /** A subscription is running (or approved, with its first charge to come). */
    subscribed: state.status === 'active' || state.status === 'past_due',
    upcoming: plan.upcoming ? { label: planLabel(plan.upcoming), from: plan.upcoming.from } : null,
    usedPeople: state.usage.users,
    usedSites: n,
  };
}
export type CrmPlanForAdmin = Awaited<ReturnType<typeof crmPlanForAdmin>>;

const price = z.number('Enter a whole number').int('Enter a whole number, without paise or cents').min(1, 'Enter a price above 0').max(100_000_000).nullable();
export const crmPlanInput = z.object({
  people: z.number().int().min(1, 'Enter how many people').max(MAX_PEOPLE),
  sites: z.number().int().min(0).max(MAX_SITES).nullable(),
  price: z.enum(['list', 'special']),
  monthly: price,
  yearly: price,
  note: z.string().trim().max(2000).default(''),
});

/** Saves the client's plan. Counts at once; what is charged changes only when the client subscribes. */
export async function setCrmPlan(tx: Tx, companyId: string, raw: z.input<typeof crmPlanInput>) {
  const v = crmPlanInput.parse(raw);
  const now = await crmPlanForAdmin(tx, companyId);
  const listed = now.listMarket;
  const size = v.price === 'list' && listed ? quote(v.people, v.sites, listed) : v;
  if (size.people < now.usedPeople) throw new Error(`${now.usedPeople} people use the CRM today. Give at least ${now.usedPeople}.`);
  if (size.sites !== null && size.sites < now.usedSites) throw new Error(`This company has ${now.usedSites} property sites. Give at least ${now.usedSites}.`);
  if (now.upcoming) throw new Error(`The client has already booked a change for ${now.upcoming.from.slice(0, 10)}. Change the plan after that day.`);
  if (v.price === 'list') {
    if (!listed) throw new Error('There is no listed price in this currency. Enter the price you agreed.');
    // The credit for unused days is worked out from the listed price, so it must be what they really pay.
    const same = now.listed && size.people === now.people && size.sites === now.sites;
    if (now.subscribed && !same) throw new Error('This client is already subscribed. They can change the plan themselves under Plan and billing, or you can agree a special price here.');
  } else if (listed && v.monthly === null && v.yearly === null) {
    throw new Error('Enter a monthly price, a yearly price, or both.');
  }
  await writeCrmPlan(tx, companyId, { people: v.people, sites: v.sites }, v.price === 'list' ? 'list' : { monthly: v.monthly, yearly: v.yearly });
  await tx.update(customPlans).set({ note: v.note || null }).where(eq(customPlans.companyId, companyId));
  return crmPlanForAdmin(tx, companyId);
}

/** 4,137 rupees must not become 4,137 dollars: the new currency's listed price applies, or none until agreed. */
export async function crmCurrencyChanged(tx: Tx, companyId: string, to: Currency, from?: Currency) {
  const now = await crmPlanForAdmin(tx, companyId);
  if (now.subscribed) throw new Error('This client is already subscribed. End that subscription before changing the currency.');
  await writeCrmPlan(tx, companyId, { people: now.people, sites: now.sites }, startPrice(to));
  if (from && marketFor(from).id !== marketFor(to).id) await platform.marketChanged(tx, companyId);
}
