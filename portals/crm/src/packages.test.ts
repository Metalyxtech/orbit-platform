import { describe, expect, it } from 'vitest';
import { biggerThan, encodePick, PACKAGES, parsePick, planChange, PRICES, quote, quoteName } from './packages';

describe('the best plan for a team', () => {
  it('sells each package at its own price', () => {
    for (const p of PACKAGES) expect(quote(p.users, p.sites)).toMatchObject({ people: p.users, sites: p.sites, monthly: p.monthly, yearly: p.yearly, extraPeople: 0, extraSites: 0 });
  });
  it('adds people and sites one by one, and moves up when that is cheaper', () => {
    expect(quote(5, 1)).toMatchObject({ people: 5, sites: 1, yearly: 41364 + 2 * 13788, monthly: 4137 + 2 * 1379 });
    expect(quoteName(quote(5, 2))).toBe('Starter + 2 more people + 1 more site');
    // Same price as Starter with 5 more people, but includes 3 sites.
    expect(quote(8, 1).pkg.id).toBe('professional');
    expect(quote(19, 3)).toMatchObject({ people: 20, sites: null, yearly: 251760 });
    expect(quote(25, 0)).toMatchObject({ people: 25, sites: null, yearly: 251760 + 5 * 8088 });
  });
  it('includes WhatsApp messages that cost far less than the plan', () => {
    expect([quote(3, 1), quote(8, 3), quote(20, null), quote(25, null)].map((q) => q.credits)).toEqual([200, 500, 1500, 1625]);
    // Every message used: ₹0.115 plus 18% GST, or AED 0.0576.
    for (const [market, each] of [['india', 0.115 * 1.18], ['uae', 0.0576]] as const)
      for (let p = 1; p <= 500; p++) expect(quote(p, 0, market).credits * each).toBeLessThan((quote(p, 0, market).yearly / 12) * 0.07);
  });
  it('costs half of Leadrat in India at every team size they list', () => {
    for (const [people, leadrat] of [[10, 2299], [20, 2099], [30, 1899], [50, 1699], [100, 1499]] as const) {
      const share = quote(people, 1).yearly / 12 / people / leadrat;
      expect(share, `${people} people`).toBeGreaterThan(0.48);
      expect(share, `${people} people`).toBeLessThan(0.51);
    }
  });
  it('costs half of Leadrat in the UAE: AED 70 a person a month, paid yearly', () => {
    for (const p of PRICES.uae.packages) {
      expect(p.yearly).toBe(p.users * 70 * 12);
      expect(quote(p.users, p.sites, 'uae')).toMatchObject({ market: 'uae', monthly: p.monthly, yearly: p.yearly });
    }
    expect(quote(25, 0, 'uae').yearly).toBe(25 * 840);
  });
  it('never charges less for more, never gives less than asked, and keeps its price when asked again', () => {
    for (const market of ['india', 'uae'] as const)
    for (let people = 1; people <= 60; people++)
      for (let sites = 0; sites <= 20; sites++) {
        const q = quote(people, sites, market);
        expect(q.people).toBeGreaterThanOrEqual(people);
        if (q.sites !== null) expect(q.sites).toBeGreaterThanOrEqual(sites);
        for (const c of ['monthly', 'yearly'] as const) {
          expect(quote(people + 1, sites, market)[c]).toBeGreaterThanOrEqual(q[c]);
          expect(quote(people, sites + 1, market)[c]).toBeGreaterThanOrEqual(q[c]);
          expect(quote(q.people, q.sites, market)[c]).toBe(q[c]);
        }
        expect(q.yearly).toBeLessThan(q.monthly * 12);
      }
  });
  it('cleans up numbers nobody should send', () => {
    expect(quote(NaN, -4)).toMatchObject({ people: 3, sites: 1 });
    expect(quote(1e9, 1e9).people).toBe(500);
  });
});

describe('changing a plan', () => {
  const five = quote(5, 1);
  it('starts fresh when nothing is paid', () => expect(planChange(five, quote(8, 3), 'yearly', 0)).toEqual({ kind: 'start', pay: 110304 }));
  it('takes the unused days off a bigger plan', () => expect(planChange(five, quote(8, 3), 'yearly', 10000)).toEqual({ kind: 'now', pay: 100304 }));
  it('waits with a smaller plan, or the same one paid another way', () => {
    expect(planChange(quote(8, 3), five, 'yearly', 10000).kind).toBe('later');
    expect(planChange(five, five, 'yearly', 900).kind).toBe('later');
  });
  it('does not swallow a yearly payment into a monthly one', () => expect(planChange(five, quote(8, 3), 'monthly', 20000).kind).toBe('blocked'));
  it('knows "all sites" is the most', () => {
    expect(biggerThan({ people: 8, sites: null }, { people: 8, sites: 3 })).toBe(true);
    expect(biggerThan({ people: 8, sites: 3 }, { people: 8, sites: null })).toBe(false);
  });
});

it('carries a choice across the sign-in, and ignores anything odd', () => {
  expect(parsePick(encodePick({ market: 'india', people: 12, sites: ['99acres', 'housing'] }))).toEqual({ market: 'india', people: 12, sites: ['99acres', 'housing'] });
  expect(parsePick('professional')).toEqual({ market: 'india', people: 8, sites: [] });
  expect(parsePick('p5_evil.99acres')).toEqual({ market: 'india', people: 5, sites: ['99acres'] });
  expect(parsePick('uae_p5_bayut.99acres')).toEqual({ market: 'uae', people: 5, sites: ['bayut'] });
  expect(encodePick(parsePick('uae_p5_bayut')!)).toBe('uae_p5_bayut');
  for (const x of ['p0_', 'p5', '<script>', null, 'p5_' + 'a'.repeat(300)]) expect(parsePick(x)).toBeNull();
});
