import { and, desc, eq, gte, isNotNull, sql } from 'drizzle-orm';
import { companies, crmCredits, crmPlans, crmWhatsapp, customPlans, type Tx } from '@orbit/db';
import { PRICES, quote, sizeFromPeople } from '../packages';
import type { MarketId } from '../market';
import { marketOf, notReady } from './shared';

// WhatsApp messages included in the plan. They apply when the number is in SteelConnect360's Meta
// account ("hosted"): Meta then bills SteelConnect360. On a client's own account Meta bills the client.

/** Before migration 0054 there are simply no credits. */
async function safe<T>(tx: Tx, fallback: T, fn: (sp: Tx) => Promise<T>) {
  try {
    return await tx.transaction((sp) => fn(sp as unknown as Tx));
  } catch (err) {
    if (notReady(err)) return fallback;
    throw err;
  }
}

/** Credits a month in the company's plan. */
async function included(tx: Tx, companyId: string) {
  const market = (await marketOf(tx, companyId)).id;
  const [p] = await tx.select().from(crmPlans).where(eq(crmPlans.companyId, companyId));
  if (p) {
    const now = p.next && new Date(p.next.from).getTime() <= Date.now() ? p.next : p;
    return quote(now.people, now.sites, market).credits;
  }
  const [deal] = await tx.select({ people: customPlans.maxUsers }).from(customPlans).where(eq(customPlans.companyId, companyId));
  const size = sizeFromPeople(deal?.people ?? 1);
  return quote(size.people, size.sites, market).credits;
}

/** This calendar month, in the company's own time. */
export const creditUse = (tx: Tx, companyId: string) =>
  safe(tx, null, async (sp) => {
    const [w] = await sp.select().from(crmWhatsapp).where(eq(crmWhatsapp.companyId, companyId));
    const plan = await included(sp, companyId);
    const start = sql`(select date_trunc('month', now() at time zone ${companies.timezone}) at time zone ${companies.timezone} from ${companies} where ${companies.id} = ${companyId})`;
    const [u] = await sp.select({ used: sql<number>`coalesce(sum(${crmCredits.credits}), 0)::int` }).from(crmCredits).where(and(eq(crmCredits.companyId, companyId), gte(crmCredits.at, start)));
    const limit = w?.credits ?? plan;
    return { hosted: w?.hosted ?? false, plan, agreed: w?.credits ?? null, limit, used: u.used, left: Math.max(0, limit - u.used) };
  });
export type CreditUse = NonNullable<Awaited<ReturnType<typeof creditUse>>>;

export const isHosted = async (tx: Tx, companyId: string) => (await safe(tx, [], (sp) => sp.select({ hosted: crmWhatsapp.hosted }).from(crmWhatsapp).where(eq(crmWhatsapp.companyId, companyId))))[0]?.hosted ?? false;

async function save(tx: Tx, companyId: string, set: { hosted?: boolean; credits?: number | null }) {
  await tx.insert(crmWhatsapp).values({ companyId, ...set }).onConflictDoUpdate({ target: crmWhatsapp.companyId, set: { ...set, updatedAt: new Date() } });
}
export const setHosted = (tx: Tx, companyId: string, hosted: boolean) => save(tx, companyId, { hosted });
export const setCredits = (tx: Tx, companyId: string, credits: number | null) => save(tx, companyId, { credits });

/** Takes one message off the month, or says why it cannot be sent. Runs before Meta is called. */
export async function reserve(tx: Tx, companyId: string, m: { id: string; to: string; template: string | null }) {
  // One at a time, so two people sending at once cannot go past the plan.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`crm_credits:${companyId}`}))`);
  const use = await creditUse(tx, companyId);
  if (!use?.hosted) return;
  // Meta charges by the buyer's country, and the plan is worked out for the company's own.
  const M = await marketOf(tx, companyId);
  if (!M.numbers.test(m.to)) throw new Error(`Included messages go to ${M.people} numbers. Use "Open in WhatsApp" for this buyer: it is free.`);
  // The first time a template is used Meta may bill it as marketing, so that much is set aside.
  const [known] = m.template ? await tx.select({ category: crmCredits.category }).from(crmCredits).where(and(eq(crmCredits.companyId, companyId), eq(crmCredits.template, m.template), isNotNull(crmCredits.category))).orderBy(desc(crmCredits.at)).limit(1) : [];
  const credits = !m.template ? 1 : known ? creditsFor(known.category!, M.id) : PRICES[M.id].marketing;
  if (credits > use.left) throw new Error(`Not enough WhatsApp messages left this month (${use.left} of ${use.limit}). Use "Open in WhatsApp", which is free, or ask your CRM admin for a bigger plan.`);
  await tx.insert(crmCredits).values({ messageId: m.id, companyId, credits, template: m.template });
}
export const creditsFor = (category: string, market: MarketId) => (category.startsWith('marketing') ? PRICES[market].marketing : 1);

/** Meta did not take the message, or did not deliver it: nothing is charged. */
export const release = (tx: Tx, companyId: string, messageId: string) => safe(tx, undefined, async (sp) => void (await sp.update(crmCredits).set({ credits: 0 }).where(and(eq(crmCredits.companyId, companyId), eq(crmCredits.messageId, messageId)))));
/** What Meta really billed it as, from the delivery event. */
export const settle = (tx: Tx, companyId: string, messageId: string, p: { billable?: boolean; category?: string }) =>
  safe(tx, undefined, async (sp) => {
    if (!p.category) return;
    const market = (await marketOf(sp, companyId)).id;
    await sp.update(crmCredits).set({ category: p.category.slice(0, 40), credits: p.billable === false ? 0 : creditsFor(p.category, market) }).where(and(eq(crmCredits.companyId, companyId), eq(crmCredits.messageId, messageId)));
  });
