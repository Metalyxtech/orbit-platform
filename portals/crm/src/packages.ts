// The CRM's prices (rupees, GST extra), by people and property sites. Pure data and functions:
// used on the landing page, at registration and under Plan and billing.
// Change prices here only. A company keeps the price it subscribed at until it changes its plan.

export type PackageId = 'starter' | 'professional' | 'enterprise';
export type PayCycle = 'monthly' | 'yearly';
/** sites: property sites included; null = all of them. credits: WhatsApp messages included each month. */
export interface CrmPackage { id: PackageId; name: string; users: number; sites: number | null; monthly: number; yearly: number; credits: number }

export const PACKAGES: CrmPackage[] = [
  { id: 'starter', name: 'Starter', users: 3, sites: 1, monthly: 1849, yearly: 18499, credits: 500 },
  { id: 'professional', name: 'Professional', users: 8, sites: 3, monthly: 3699, yearly: 36999, credits: 1500 },
  { id: 'enterprise', name: 'Enterprise', users: 20, sites: null, monthly: 6849, yearly: 68499, credits: 5000 },
];
export const EXTRA_PERSON = { monthly: 370, yearly: 3700, credits: 100 };
export const EXTRA_SITE = { monthly: 300, yearly: 3000 };
/**
 * One credit is one reply or one update; Meta charges about 7.5 times as much for a marketing message
 * (₹0.86 against ₹0.115 plus GST in late 2026), so that takes 8. Used up in full, the credits cost
 * SteelConnect360 about ₹70, ₹205 and ₹680 a month. Check Meta's rate card before raising them.
 */
export const MARKETING_CREDITS = 8;
export const MAX_PEOPLE = 500;
export const MAX_SITES = 20;

/** Property sites a company can connect. collect: the site also lets a CRM fetch leads (not built yet). */
export const PROPERTY_SITES: { id: string; name: string; collect?: boolean }[] = [
  { id: '99acres', name: '99acres', collect: true },
  { id: 'magicbricks', name: 'Magicbricks' },
  { id: 'housing', name: 'Housing.com', collect: true },
  { id: 'nobroker', name: 'NoBroker' },
  { id: 'squareyards', name: 'Square Yards' },
  { id: 'proptiger', name: 'PropTiger' },
  { id: 'commonfloor', name: 'CommonFloor' },
];

export interface PlanSize { people: number; sites: number | null }
export interface Quote extends PlanSize { pkg: CrmPackage; extraPeople: number; extraSites: number; credits: number; monthly: number; yearly: number }
const whole = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.floor(Number(n) || 0)));

/**
 * The cheapest way to get this many people and sites: a package, plus extra people or sites on top.
 * The answer's people and sites are what the plan really includes (a package may include more).
 */
export function quote(people: number, sites: number | null): Quote {
  const p = whole(people, 1, MAX_PEOPLE);
  const s = sites === null ? null : whole(sites, 0, MAX_SITES);
  const all = PACKAGES.filter((x) => s !== null || x.sites === null).map((pkg) => {
    const extraPeople = Math.max(0, p - pkg.users);
    const extraSites = pkg.sites === null ? 0 : Math.max(0, s! - pkg.sites);
    const price = (c: PayCycle) => pkg[c] + extraPeople * EXTRA_PERSON[c] + extraSites * EXTRA_SITE[c];
    return { pkg, extraPeople, extraSites, credits: pkg.credits + extraPeople * EXTRA_PERSON.credits, monthly: price('monthly'), yearly: price('yearly'), people: pkg.users + extraPeople, sites: pkg.sites === null ? null : pkg.sites + extraSites };
  });
  // Same price: the bigger package, which includes more.
  return all.reduce((best, x) => (x.yearly <= best.yearly ? x : best));
}
export const priceOf = (q: Quote, c: PayCycle) => q[c];
const more = (n: number, one: string, many: string) => `${n} more ${n === 1 ? one : many}`;
export const quoteName = (q: Quote) => [q.pkg.name, q.extraPeople ? more(q.extraPeople, 'person', 'people') : '', q.extraSites ? more(q.extraSites, 'site', 'sites') : ''].filter(Boolean).join(' + ');
export const sitesText = (n: number | null) => (n === null ? 'all property sites' : `${n} property ${n === 1 ? 'site' : 'sites'}`);
export const planLabel = (q: PlanSize) => `EstateDesk CRM: ${q.people} people, ${sitesText(q.sites)}`;
export const biggerThan = (a: PlanSize, b: PlanSize) => a.people > b.people || (b.sites !== null && (a.sites === null || a.sites > b.sites));

/**
 * What changing the plan costs. credit: the unused part of what is already paid (0 = nothing paid yet).
 *  start: nothing paid yet, so the new plan simply takes over;
 *  now:   more people or sites, paid now less the credit, and a new period begins;
 *  later: the same or fewer, from the day the paid period ends;
 *  blocked: the credit is worth more than the new price (yearly to a bigger monthly plan).
 */
export function planChange(from: PlanSize, to: Quote, cycle: PayCycle, credit: number): { kind: 'start' | 'now' | 'later' | 'blocked'; pay: number } {
  const price = to[cycle];
  if (credit <= 0) return { kind: 'start', pay: price };
  if (!biggerThan(to, from)) return { kind: 'later', pay: price };
  return price > credit ? { kind: 'now', pay: price - credit } : { kind: 'blocked', pay: 0 };
}

/** What a visitor picked, kept in the address and a cookie across the sign-in: "p5_99acres.housing". */
export interface Pick { people: number; sites: string[] }
export const encodePick = (p: Pick) => `p${p.people}_${p.sites.join('.')}`;
export function parsePick(raw: unknown): Pick | null {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const pkg = PACKAGES.find((x) => x.id === raw);
  if (pkg) return { people: pkg.users, sites: [] };
  const m = raw.match(/^p(\d{1,3})_([a-z0-9.]*)$/);
  if (!m || Number(m[1]) < 1) return null;
  return { people: whole(Number(m[1]), 1, MAX_PEOPLE), sites: knownSites(m[2].split('.')) };
}
export const knownSites = (ids: string[]) => PROPERTY_SITES.filter((s) => ids.includes(s.id)).map((s) => s.id);
export const DEFAULT_PICK: Pick = { people: 5, sites: [] };

/** The size of a company that registered before plans had one: the package with that many people. */
export const sizeFromPeople = (people: number): PlanSize => ({ people, sites: (PACKAGES.find((p) => p.users >= people) ?? PACKAGES[2]).sites });
/** At the listed price. A price SteelConnect360 agreed by hand is not: the company cannot change that plan itself. */
export function atListPrice(deal: { enabled: boolean; monthlyPrice: number | null; yearlyPrice: number | null; maxUsers: number | null } | null | undefined, size: PlanSize) {
  const q = quote(size.people, size.sites);
  return !!deal?.enabled && deal.yearlyPrice === q.yearly && (deal.monthlyPrice === null || deal.monthlyPrice === q.monthly) && deal.maxUsers === size.people;
}
