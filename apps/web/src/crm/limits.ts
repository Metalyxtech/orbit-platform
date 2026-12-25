import { eq } from 'drizzle-orm';
import { crmPlans, customPlans, type Tx } from '@orbit/db';
import { listMarket, type MarketId } from '@orbit/portal-crm/market';
import { marketOf } from '@orbit/portal-crm/server';
import { atListPrice, PACKAGES, planLabel, quote, sizeFromPeople, type PlanSize, type Quote } from '@orbit/portal-crm/packages';

// What a CRM company's subscription includes: people and property sites. The price is saved as the
// company's custom plan (custom_plans); its size is in crm_plans (migration 0053).

/** Migration 0053 has not run yet. */
const missing = (err: unknown) => {
  const code = (err as { code?: string })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
  return code === '42P01' || /relation "crm_\w+" does not exist/.test(String(err));
};
/** Runs a statement on the CRM's own tables; before their migration it is skipped. */
export async function whenReady<T>(tx: Tx, fallback: T, fn: (sp: Tx) => Promise<T>): Promise<T> {
  try {
    return await tx.transaction((sp) => fn(sp as unknown as Tx));
  } catch (err) {
    if (missing(err)) return fallback;
    throw err;
  }
}

/** A changed plan, applied once its checkout is confirmed. */
export interface CrmChange extends PlanSize {
  /** A smaller plan starts on this day; until then the company keeps what it paid for. */
  from?: string;
  paid?: { amount: number; from: string; until: string };
}

type Deal = Pick<typeof customPlans.$inferSelect, 'enabled' | 'monthlyPrice' | 'yearlyPrice' | 'maxUsers'> | null;

export async function crmPlanOf(tx: Tx, companyId: string, deal: Deal, now = Date.now()) {
  const rows = await whenReady(tx, null, (sp) => sp.select().from(crmPlans).where(eq(crmPlans.companyId, companyId)));
  const row = rows?.[0] ?? null;
  const people = deal?.maxUsers ?? PACKAGES[1].users;
  const next = row?.next ?? null;
  const started = !!next && new Date(next.from).getTime() <= now;
  const current: PlanSize = started ? { people: next.people, sites: next.sites } : row ? { people: row.people, sites: row.sites } : sizeFromPeople(people);
  const latest: PlanSize = next ? { people: next.people, sites: next.sites } : current;
  // A price SteelConnect360 agreed with this company stays as agreed: no self-service on top of it.
  const market: MarketId = (await marketOf(tx, companyId)).id;
  const selfServe = atListPrice(deal, latest, market);
  return {
    current: selfServe ? current : { people, sites: row ? current.sites : null },
    selfServe,
    ready: !!rows,
    upcoming: next && !started ? next : null,
    paid: row?.paid && new Date(row.paid.until).getTime() > now ? row.paid : null,
  };
}
export type CrmPlanState = Awaited<ReturnType<typeof crmPlanOf>>;

/** list: the listed price of its country; none: not agreed yet (no listed price there); or a price agreed with this company. */
export type CrmPrice = 'list' | 'none' | { monthly: number | null; yearly: number | null };

export const startPrice = (currency: string): CrmPrice => (listMarket(currency) ? 'list' : 'none');
/** Saves the size and its price. At a special price the size is exactly what was agreed. */
export async function writeCrmPlan(tx: Tx, companyId: string, c: CrmChange, price: CrmPrice = 'list') {
  const q: Quote = quote(c.people, c.sites, (await marketOf(tx, companyId)).id);
  const size = typeof price === 'object' ? { people: c.people, sites: c.sites } : { people: q.people, sites: q.sites };
  const [monthlyPrice, yearlyPrice] = price === 'list' ? [q.monthly, q.yearly] : price === 'none' ? [null, null] : [price.monthly, price.yearly];
  const later = c.from ? { next: { ...size, from: c.from } } : null;
  await whenReady(tx, undefined, async (sp) => {
    const change = { ...(later ?? { ...size, next: null }), ...(later ? {} : { paid: c.paid ?? null }), updatedAt: new Date() };
    await sp.insert(crmPlans).values({ companyId, ...size, ...change }).onConflictDoUpdate({ target: crmPlans.companyId, set: change });
  });
  const deal = { enabled: true, label: planLabel(size), monthlyPrice, yearlyPrice, maxUsers: size.people };
  await tx.insert(customPlans).values({ companyId, ...deal }).onConflictDoUpdate({ target: customPlans.companyId, set: { ...deal, updatedAt: new Date() } });
}
