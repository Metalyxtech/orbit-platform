import type { MarketId } from './market';

// The CRM's prices, by country, people and property sites. Pure data and functions:
// used on the landing page, at registration and under Plan and billing.
// Change prices here only. A company keeps the price it subscribed at until it changes its plan.

export type PackageId = 'starter' | 'professional' | 'enterprise';
export type PayCycle = 'monthly' | 'yearly';
/** sites: property sites included; null = all of them. credits: WhatsApp messages included each month. extra: its own price for each person more. */
export interface CrmPackage { id: PackageId; name: string; users: number; sites: number | null; monthly: number; yearly: number; credits: number; extra?: { monthly: number; yearly: number } }

/**
 * Prices by country, before tax, half of Leadrat's (December 2026). India: Leadrat lists ₹2,299 a person a
 * month at 10 people, 2,099 at 20, 1,899 at 30, 1,699 at 50 and 1,499 at 100, paid yearly. Ours: ₹1,149, ₹1,049 on
 * Enterprise, and ₹674 for each person above 20, which keeps bigger teams at half too. The UAE is half of what Leadrat lists there (AED 140 a person a month,
 * paid yearly, December 2026): AED 70 a person a month paid yearly, AED 84 paid monthly.
 *
 * WhatsApp: one credit is one reply or one update. Meta charges more for a marketing message (₹0.86
 * against ₹0.115 in India, AED 0.21 against 0.058 in the UAE, late 2026), so that takes `marketing`
 * credits. Used up in full they cost SteelConnect360 up to 6% of the plan. Check Meta's rate card before
 * raising them.
 */
export const PRICES: Record<MarketId, { packages: CrmPackage[]; person: { monthly: number; yearly: number; credits: number }; site: { monthly: number; yearly: number }; marketing: number }> = {
  india: {
    packages: [
      { id: 'starter', name: 'Starter', users: 3, sites: 1, monthly: 4137, yearly: 41364, credits: 200 },
      { id: 'professional', name: 'Professional', users: 8, sites: 3, monthly: 11032, yearly: 110304, credits: 500 },
      { id: 'enterprise', name: 'Enterprise', users: 20, sites: null, monthly: 25180, yearly: 251760, credits: 1500, extra: { monthly: 809, yearly: 8088 } },
    ],
    person: { monthly: 1379, yearly: 13788, credits: 25 },
    site: { monthly: 300, yearly: 3000 },
    marketing: 8,
  },
  uae: {
    packages: [
      { id: 'starter', name: 'Starter', users: 3, sites: 1, monthly: 252, yearly: 2520, credits: 200 },
      { id: 'professional', name: 'Professional', users: 8, sites: 3, monthly: 672, yearly: 6720, credits: 500 },
      { id: 'enterprise', name: 'Enterprise', users: 20, sites: null, monthly: 1680, yearly: 16800, credits: 1500 },
    ],
    person: { monthly: 84, yearly: 840, credits: 25 },
    site: { monthly: 25, yearly: 250 },
    marketing: 4,
  },
};
/** The team sizes, the same in every country. */
export const PACKAGES = PRICES.india.packages;
export const MAX_PEOPLE = 500;
export const MAX_SITES = 20;

/** Property sites a company can connect. collect: the site also lets a CRM fetch leads (not built yet). */
export const PROPERTY_SITES: { id: string; name: string; market: MarketId; collect?: boolean }[] = [
  { id: '99acres', name: '99acres', market: 'india', collect: true },
  { id: 'magicbricks', name: 'Magicbricks', market: 'india' },
  { id: 'housing', name: 'Housing.com', market: 'india', collect: true },
  { id: 'nobroker', name: 'NoBroker', market: 'india' },
  { id: 'squareyards', name: 'Square Yards', market: 'india' },
  { id: 'proptiger', name: 'PropTiger', market: 'india' },
  { id: 'commonfloor', name: 'CommonFloor', market: 'india' },
  { id: 'bayut', name: 'Bayut', market: 'uae' },
  { id: 'propertyfinder', name: 'Property Finder', market: 'uae' },
  { id: 'dubizzle', name: 'Dubizzle', market: 'uae' },
];
export const sitesIn = (market: MarketId) => PROPERTY_SITES.filter((s) => s.market === market);

export interface PlanSize { people: number; sites: number | null }
export interface Quote extends PlanSize { market: MarketId; pkg: CrmPackage; extraPeople: number; extraSites: number; credits: number; monthly: number; yearly: number }
const whole = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.floor(Number(n) || 0)));

/**
 * The cheapest way to get this many people and sites: a package, plus extra people or sites on top.
 * The answer's people and sites are what the plan really includes (a package may include more).
 */
export function quote(people: number, sites: number | null, market: MarketId = 'india'): Quote {
  const { packages, person, site } = PRICES[market];
  const p = whole(people, 1, MAX_PEOPLE);
  const s = sites === null ? null : whole(sites, 0, MAX_SITES);
  const all = packages.filter((x) => s !== null || x.sites === null).map((pkg) => {
    const extraPeople = Math.max(0, p - pkg.users);
    const extraSites = pkg.sites === null ? 0 : Math.max(0, s! - pkg.sites);
    const price = (c: PayCycle) => pkg[c] + extraPeople * (pkg.extra ?? person)[c] + extraSites * site[c];
    return { market, pkg, extraPeople, extraSites, credits: pkg.credits + extraPeople * person.credits, monthly: price('monthly'), yearly: price('yearly'), people: pkg.users + extraPeople, sites: pkg.sites === null ? null : pkg.sites + extraSites };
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

/** What a visitor picked, kept in the address and a cookie across the sign-in: "p5_99acres.housing", "uae_p5_bayut". */
export interface Pick { market: MarketId; people: number; sites: string[] }
export const encodePick = (p: Pick) => `${p.market === 'uae' ? 'uae_' : ''}p${p.people}_${p.sites.join('.')}`;
export function parsePick(raw: unknown): Pick | null {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const pkg = PACKAGES.find((x) => x.id === raw);
  if (pkg) return { market: 'india', people: pkg.users, sites: [] };
  const m = raw.match(/^(uae_)?p(\d{1,3})_([a-z0-9.]*)$/);
  if (!m || Number(m[2]) < 1) return null;
  const market = m[1] ? 'uae' : 'india';
  return { market, people: whole(Number(m[2]), 1, MAX_PEOPLE), sites: knownSites(m[3].split('.'), market) };
}
export const knownSites = (ids: string[], market: MarketId) => sitesIn(market).filter((s) => ids.includes(s.id)).map((s) => s.id);
export const DEFAULT_PICK: Pick = { market: 'india', people: 5, sites: [] };

/** The size of a company that registered before plans had one: the package with that many people. */
export const sizeFromPeople = (people: number): PlanSize => ({ people, sites: (PACKAGES.find((p) => p.users >= people) ?? PACKAGES[2]).sites });
/** At the listed price. A price SteelConnect360 agreed by hand is not: the company cannot change that plan itself. */
export function atListPrice(deal: { enabled: boolean; monthlyPrice: number | null; yearlyPrice: number | null; maxUsers: number | null } | null | undefined, size: PlanSize, market: MarketId = 'india') {
  const q = quote(size.people, size.sites, market);
  return !!deal?.enabled && deal.yearlyPrice === q.yearly && (deal.monthlyPrice === null || deal.monthlyPrice === q.monthly) && deal.maxUsers === size.people;
}
