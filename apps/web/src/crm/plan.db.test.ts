import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { SessionContext } from '@orbit/core';
import { setCompanyIndustry } from '@orbit/core';
import { getDb } from '@orbit/core/next';
import { billingEvents, companies, companyPortals, companySubscriptions, crmPlans, crmPortals, crmProjects, customPlans, memberships, users, withTenant, type Tx } from '@orbit/db';
import type { RzSubscription } from '../billing/razorpay';

// A pretend Razorpay: remembers what it was asked to create and cancel. No network.
const rzp = vi.hoisted(() => ({ subs: [] as { id: string; startAt?: number; addons?: { amount: number }[]; planAmount: number }[], cancelled: [] as { id: string; atEnd: boolean }[], plans: new Map<string, number>(), live: new Map<string, Record<string, unknown>>() }));
vi.mock('../billing/razorpay', () => ({
  planKey: async (k: string) => k,
  publicKeyId: async () => 'rzp_test',
  createPlan: async (p: { amount: number }) => { const id = `plan_${rzp.plans.size}_${Math.random()}`; rzp.plans.set(id, p.amount); return { id }; },
  createSubscription: async (i: { planId: string; startAt?: number; addons?: { amount: number }[] }) => { const id = `sub_${rzp.subs.length}_${Math.random()}`; rzp.subs.push({ id, startAt: i.startAt, addons: i.addons, planAmount: rzp.plans.get(i.planId)! }); return { id, status: 'created' }; },
  cancelSubscription: async (id: string, atEnd: boolean) => { rzp.cancelled.push({ id, atEnd }); return { id, status: atEnd ? 'active' : 'cancelled' }; },
  fetchSubscription: async (id: string) => rzp.live.get(id),
  verifyCheckoutSignature: async () => true,
}));
import { billingState, confirmCheckout } from '../billing/state';
import { saveBillingSettings } from '../billing/admin';
import { platform, portals } from '@orbit/portal-crm/server';
import { crmCurrencyChanged, crmPlanForAdmin, setCrmPlan } from './admin';
import { crmBilling, startCrmCheckout, startCrmPlan, unusedValue } from './plan';

const DAY = 864e5;

it('values only days that were really paid for', () => {
  const now = Date.parse('2027-03-16T00:00:00Z');
  const o = { paid: null, rzStatus: 'active', cycle: 'monthly', price: 3100, periodEnd: '2027-04-01T00:00:00Z' };
  expect(unusedValue(o, now)).toBe(1600); // 16 of 31 days left
  expect(unusedValue({ ...o, rzStatus: 'authenticated' }, now)).toBe(0); // the first charge is still to come
  expect(unusedValue({ ...o, periodEnd: '2027-03-01T00:00:00Z' }, now)).toBe(0);
  expect(unusedValue({ ...o, rzStatus: 'authenticated', paid: { amount: 1000, from: '2027-03-06T00:00:00Z', until: '2027-03-26T00:00:00Z' } }, now)).toBe(500);
});

// Local only: CRM_TEST_DB=1 with the app's database settings.
describe.skipIf(!process.env.CRM_TEST_DB)('CRM subscriptions on a real database', () => {
  let ctx: SessionContext & { requestId: string };
  const run = async <T>(fn: (tx: Tx) => Promise<T>) => withTenant(await getDb(), { companyId: ctx.companyId, userId: ctx.userId }, fn);
  const bill = () => run(async (tx) => { const state = await billingState(tx, ctx); return { state, crm: (await crmBilling(tx, ctx.companyId, state))! }; });
  const checkout = (v: { people: number; sites: number; cycle: 'monthly' | 'yearly' }) => run((tx) => startCrmCheckout(tx, ctx as never, v));
  const confirm = async (id: string, live: Partial<RzSubscription>) => {
    rzp.live.set(id, { id, current_end: null, charge_at: null, ...live });
    await run((tx) => confirmCheckout(tx, ctx as never, { paymentId: 'pay_12345', subscriptionId: id, signature: 'x'.repeat(64) }));
  };
  const unix = (days: number) => Math.floor((Date.now() + days * DAY) / 1000);
  /** Pays for a plan that began `usedDays` ago. */
  async function subscribed(v: { people: number; sites: number; cycle: 'monthly' | 'yearly' }, leftDays: number) {
    const c = await checkout(v);
    await confirm(c.subscriptionId, { status: 'active', current_end: unix(leftDays) });
    return c.subscriptionId;
  }

  beforeEach(async () => {
    const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const db = await getDb();
    const [c] = await db.insert(companies).values({ name: `CRM bill ${tag}`, slug: `crm-bill-${tag}`, status: 'active', timezone: 'Asia/Kolkata', emailDomains: [] }).returning();
    const [u] = await db.insert(users).values({ workosUserId: `t|${tag}`, email: `${tag}@example.com`, name: 'Owner' }).returning();
    ctx = { userId: u.id, email: u.email, name: u.name, isSuperAdmin: false, companyId: c.id, companyName: c.name, companyStage: c.stage, timezone: c.timezone, membershipId: '', role: 'company_admin', title: 'Owner', requestId: crypto.randomUUID() } as never;
    await run(async (tx) => {
      const [m] = await tx.insert(memberships).values({ companyId: c.id, userId: u.id, role: 'company_admin', title: 'Owner', status: 'active' }).returning();
      ctx.membershipId = m.id;
      await tx.insert(companyPortals).values({ companyId: c.id, portal: 'estatedesk', enabled: true });
      await setCompanyIndustry(tx, c.id, 'realestate');
      await startCrmPlan(tx, c.id, { currency: 'INR', trialDays: 7, people: '5', sites: '99acres.evil' });
    });
    rzp.cancelled.length = 0;
  });

  it('registers with the chosen people and sites, and limits the trial to them', async () => {
    const { state, crm } = await bill();
    expect(state).toMatchObject({ status: 'trial', limits: { users: 5, portals: ['estatedesk'] } });
    expect(crm).toMatchObject({ selfServe: true, people: 5, sites: 1, yearly: 68940, monthly: 6895, cycle: null, credit: 0, usedSites: 1 });
  });

  it('charges after the trial, and gives nothing before payment is confirmed', async () => {
    const c = await checkout({ people: 12, sites: 3, cycle: 'monthly' });
    const sub = rzp.subs.at(-1)!;
    expect(sub.planAmount).toBe(Math.round((11032 + 4 * 1379) * 1.18 * 100));
    expect(sub.addons).toBeUndefined();
    expect(sub.startAt! - unix(7)).toBeLessThan(60);
    expect((await bill()).state.limits.users).toBe(5);
    await confirm(c.subscriptionId, { status: 'authenticated', charge_at: sub.startAt });
    const after = await bill();
    expect(after.state).toMatchObject({ status: 'active', cycle: 'monthly', limits: { users: 12 } });
    expect(after.crm).toMatchObject({ people: 12, sites: 3, credit: 0, cycle: 'monthly' });
    // Changed again before the first charge: the unpaid subscription is stopped at once, or both would charge.
    const again = await checkout({ people: 13, sites: 3, cycle: 'monthly' });
    await confirm(again.subscriptionId, { status: 'authenticated', charge_at: sub.startAt });
    expect(rzp.cancelled).toEqual([{ id: c.subscriptionId, atEnd: false }]);
  });

  it('takes more people now, for the price less the unused days', async () => {
    const old = await subscribed({ people: 5, sites: 1, cycle: 'yearly' }, 182.5);
    const { crm } = await bill();
    expect(crm.credit).toBeGreaterThan(34300);
    expect(crm.credit).toBeLessThan(34600);
    const c = await checkout({ people: 8, sites: 3, cycle: 'yearly' });
    const sub = rzp.subs.at(-1)!;
    expect(sub.addons![0].amount).toBe(Math.round((110304 - crm.credit) * 1.18 * 100));
    expect(sub.startAt! - unix(364)).toBeGreaterThan(0);
    await confirm(c.subscriptionId, { status: 'authenticated', charge_at: sub.startAt });
    expect(rzp.cancelled).toEqual([{ id: old, atEnd: false }]);
    const after = await bill();
    expect(after.crm).toMatchObject({ people: 8, sites: 3 });
    // The new year is paid in full, so nearly all of it counts towards a further upgrade.
    expect(after.crm.credit).toBeGreaterThan(109900);
    expect(after.crm.credit).toBeLessThanOrEqual(110304);
    await expect(checkout({ people: 9, sites: 3, cycle: 'monthly' })).rejects.toThrow('choose yearly');
  });

  it('keeps what was paid for until a smaller plan starts', async () => {
    const old = await subscribed({ people: 8, sites: 3, cycle: 'yearly' }, 100);
    const c = await checkout({ people: 3, sites: 1, cycle: 'monthly' });
    const sub = rzp.subs.at(-1)!;
    expect(sub.addons).toBeUndefined();
    expect(Math.abs(sub.startAt! - unix(100))).toBeLessThan(60);
    await confirm(c.subscriptionId, { status: 'authenticated', charge_at: sub.startAt });
    expect(rzp.cancelled).toEqual([{ id: old, atEnd: true }]);
    const now = await bill();
    expect(now.state.limits.users).toBe(8);
    expect(now.crm).toMatchObject({ people: 8, sites: 3, upcoming: { label: 'EstateDesk CRM: 3 people, 1 property site' } });
    await expect(checkout({ people: 20, sites: 5, cycle: 'yearly' })).rejects.toThrow('already booked');
    // The day comes.
    await run(async (tx) => {
      const [p] = await tx.select().from(crmPlans).where(eq(crmPlans.companyId, ctx.companyId));
      await tx.update(crmPlans).set({ next: { ...p.next!, from: new Date(Date.now() - 1000).toISOString() } }).where(eq(crmPlans.companyId, ctx.companyId));
    });
    const later = await bill();
    expect(later.state.limits.users).toBe(3);
    expect(later.crm).toMatchObject({ people: 3, sites: 1, upcoming: null, selfServe: true });
  });

  it('refuses a plan smaller than what is used, the same plan, and a price agreed by hand', async () => {
    await run((tx) => tx.insert(crmPortals).values(['a', 'b', 'c', 'd'].map((name) => ({ companyId: ctx.companyId, site: 'other', name }))));
    await expect(checkout({ people: 5, sites: 1, cycle: 'yearly' })).rejects.toThrow('5 property sites');
    await subscribed({ people: 5, sites: 5, cycle: 'yearly' }, 300);
    await expect(checkout({ people: 5, sites: 5, cycle: 'yearly' })).rejects.toThrow('already on this plan');
    await run((tx) => tx.update(customPlans).set({ yearlyPrice: 12345 }).where(eq(customPlans.companyId, ctx.companyId)));
    await expect(checkout({ people: 9, sites: 5, cycle: 'yearly' })).rejects.toThrow('arranged by');
  });

  it('keeps the price of a company from before sized plans until it is moved to the listed one', async () => {
    await run(async (tx) => {
      await tx.delete(crmPlans).where(eq(crmPlans.companyId, ctx.companyId));
      await tx.update(customPlans).set({ label: 'EstateDesk CRM Professional', monthlyPrice: null, yearlyPrice: 36999, maxUsers: 8 }).where(eq(customPlans.companyId, ctx.companyId));
    });
    expect((await bill()).crm).toMatchObject({ selfServe: false, people: 8, sites: null });
    expect(await run((tx) => crmPlanForAdmin(tx, ctx.companyId))).toMatchObject({ yearly: 36999, listed: false });
    await run((tx) => setCrmPlan(tx, ctx.companyId, { people: 8, sites: 3, price: 'list', monthly: null, yearly: null }));
    expect((await bill()).crm).toMatchObject({ selfServe: true, people: 8, sites: 3 });
    await subscribed({ people: 6, sites: 2, cycle: 'monthly' }, 30);
    expect((await bill()).crm).toMatchObject({ selfServe: true, people: 6, sites: 2, cycle: 'monthly' });
  });

  it('lets Super Admin set the size and a special price, and keeps the client to it', async () => {
    const set = (v: Partial<Parameters<typeof setCrmPlan>[2]>) => run((tx) => setCrmPlan(tx, ctx.companyId, { people: 5, sites: 1, price: 'list', monthly: null, yearly: null, ...v }));
    expect(await set({ people: 12, sites: 2 })).toMatchObject({ listed: true, people: 12, sites: 3, yearly: 110304 + 4 * 13788 });
    await expect(set({ price: 'special' })).rejects.toThrow('Enter a monthly price');
    expect(await set({ people: 30, sites: 4, price: 'special', yearly: 60000, note: 'Friend of the house' })).toMatchObject({ listed: false, people: 30, sites: 4, monthly: null, yearly: 60000, note: 'Friend of the house' });
    expect((await bill()).state.limits.users).toBe(30);
    expect((await bill()).crm).toMatchObject({ selfServe: false, people: 30, sites: 4 });
    expect(await run((tx) => portals.siteLimit(tx, ctx.companyId))).toBe(4);
    await run((tx) => tx.insert(crmPortals).values({ companyId: ctx.companyId, site: 'other', name: 'Second' }));
    await expect(set({ sites: 1, price: 'special', yearly: 100 })).rejects.toThrow('2 property sites');
    expect(await set({ people: 5, sites: null, price: 'special', monthly: 900 })).toMatchObject({ sites: null });
    expect(await set({ people: 5, sites: 2 })).toMatchObject({ listed: true, people: 5, sites: 2 });
  });

  it('never lets a subscribed client’s credit follow a price it did not pay', async () => {
    await subscribed({ people: 5, sites: 1, cycle: 'yearly' }, 300);
    const set = (v: Partial<Parameters<typeof setCrmPlan>[2]>) => run((tx) => setCrmPlan(tx, ctx.companyId, { people: 5, sites: 1, price: 'list', monthly: null, yearly: null, ...v }));
    await expect(set({ people: 20 })).rejects.toThrow('already subscribed');
    expect(await set({})).toMatchObject({ listed: true, people: 5 });
    expect(await set({ people: 20, price: 'special', yearly: 30000 })).toMatchObject({ listed: false, people: 20, subscribed: true });
    await expect(set({})).rejects.toThrow('already subscribed');
    await expect(run((tx) => crmCurrencyChanged(tx, ctx.companyId, 'USD'))).rejects.toThrow('already subscribed');
  });

  it('does not turn a rupee price into dollars', async () => {
    const to = (currency: 'INR' | 'USD') => run(async (tx) => { await saveBillingSettings(tx, ctx.companyId, { currency, showPlans: false, trialDays: 7 }); await crmCurrencyChanged(tx, ctx.companyId, currency); return crmPlanForAdmin(tx, ctx.companyId); });
    expect(await to('USD')).toMatchObject({ currency: 'USD', listed: false, monthly: null, yearly: null, people: 5 });
    await expect(run((tx) => setCrmPlan(tx, ctx.companyId, { people: 5, sites: 1, price: 'list', monthly: null, yearly: null }))).rejects.toThrow('no listed price in this currency');
    expect(await to('INR')).toMatchObject({ currency: 'INR', listed: true, yearly: 68940 });
  });

  it('sells the UAE plan in dirhams with no tax, and moves the CRM to UAE rules', async () => {
    const to = (currency: 'INR' | 'AED', from: 'INR' | 'AED') => run(async (tx) => { await saveBillingSettings(tx, ctx.companyId, { currency, showPlans: false, trialDays: 7 }); await crmCurrencyChanged(tx, ctx.companyId, currency, from); return crmPlanForAdmin(tx, ctx.companyId); });
    expect(await to('AED', 'INR')).toMatchObject({ currency: 'AED', listed: true, people: 5, yearly: 5 * 840, monthly: 5 * 84 });
    expect(await run((tx) => platform.platformSettings(tx, ctx.companyId))).toMatchObject({ gstPct: 0, stampPct: 4, regPct: 0 });
    expect((await bill()).crm).toMatchObject({ selfServe: true, market: 'uae', currency: 'AED', yearly: 4200 });
    expect(await run((tx) => portals.siteLimit(tx, ctx.companyId))).toBe(1);
    const c = await checkout({ people: 8, sites: 3, cycle: 'yearly' });
    expect(c.currency).toBe('AED');
    expect(rzp.subs.at(-1)!.planAmount).toBe(6720 * 100);
    await confirm(c.subscriptionId, { status: 'active', current_end: unix(365) });
    expect((await bill()).state).toMatchObject({ status: 'active', currency: 'AED', limits: { users: 8 } });
  });

  it('does not turn a project’s rupee prices into dirhams', async () => {
    await run((tx) => tx.insert(crmProjects).values({ companyId: ctx.companyId, name: 'Old prices', rate: 6400 }));
    await expect(run(async (tx) => { await saveBillingSettings(tx, ctx.companyId, { currency: 'AED', showPlans: false, trialDays: 7 }); await crmCurrencyChanged(tx, ctx.companyId, 'AED', 'INR'); })).rejects.toThrow('old currency');
    expect((await bill()).crm.currency).toBe('INR');
  });

  it('counts a confirmed payment once', async () => {
    const c = await checkout({ people: 8, sites: 3, cycle: 'monthly' });
    await confirm(c.subscriptionId, { status: 'active', current_end: unix(30) });
    await confirm(c.subscriptionId, { status: 'active', current_end: unix(30) });
    const done = await run((tx) => tx.select().from(billingEvents).where(eq(billingEvents.type, 'checkout.completed')));
    expect(done).toHaveLength(1);
    expect((await run((tx) => tx.select().from(companySubscriptions)))[0].razorpaySubscriptionId).toBe(c.subscriptionId);
  });
});
