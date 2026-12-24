import { describe, expect, it } from 'vitest';
import { biggerThan, encodePick, PACKAGES, parsePick, planChange, quote, quoteName } from './packages';

describe('the best plan for a team', () => {
  it('sells each package at its own price', () => {
    for (const p of PACKAGES) expect(quote(p.users, p.sites)).toMatchObject({ people: p.users, sites: p.sites, monthly: p.monthly, yearly: p.yearly, extraPeople: 0, extraSites: 0 });
  });
  it('adds people and sites one by one, and moves up when that is cheaper', () => {
    expect(quote(5, 1)).toMatchObject({ people: 5, sites: 1, yearly: 18499 + 2 * 3700, monthly: 1849 + 2 * 370 });
    expect(quoteName(quote(5, 2))).toBe('Starter + 2 more people + 1 more site');
    expect(quote(8, 1).pkg.id).toBe('professional'); // same price as Starter with 5 more people, but includes 3 sites
    expect(quote(17, 3)).toMatchObject({ people: 20, sites: null, yearly: 68499 });
    expect(quote(25, 0)).toMatchObject({ people: 25, sites: null, yearly: 68499 + 5 * 3700 });
  });
  it('includes WhatsApp messages that cost far less than the plan', () => {
    expect([quote(3, 1), quote(8, 3), quote(20, null), quote(25, null)].map((q) => q.credits)).toEqual([500, 1500, 5000, 5500]);
    // ₹0.115 a credit plus 18% GST, all of them used.
    for (let p = 1; p <= 500; p++) expect(quote(p, 0).credits * 0.115 * 1.18).toBeLessThan((quote(p, 0).yearly / 12) * 0.12);
  });
  it('never charges less for more, never gives less than asked, and keeps its price when asked again', () => {
    for (let people = 1; people <= 60; people++)
      for (let sites = 0; sites <= 12; sites++) {
        const q = quote(people, sites);
        expect(q.people).toBeGreaterThanOrEqual(people);
        if (q.sites !== null) expect(q.sites).toBeGreaterThanOrEqual(sites);
        for (const c of ['monthly', 'yearly'] as const) {
          expect(quote(people + 1, sites)[c]).toBeGreaterThanOrEqual(q[c]);
          expect(quote(people, sites + 1)[c]).toBeGreaterThanOrEqual(q[c]);
          expect(quote(q.people, q.sites)[c]).toBe(q[c]);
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
  it('starts fresh when nothing is paid', () => expect(planChange(five, quote(8, 3), 'yearly', 0)).toEqual({ kind: 'start', pay: 36999 }));
  it('takes the unused days off a bigger plan', () => expect(planChange(five, quote(8, 3), 'yearly', 10000)).toEqual({ kind: 'now', pay: 26999 }));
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
  expect(parsePick(encodePick({ people: 12, sites: ['99acres', 'housing'] }))).toEqual({ people: 12, sites: ['99acres', 'housing'] });
  expect(parsePick('professional')).toEqual({ people: 8, sites: [] });
  expect(parsePick('p5_evil.99acres')).toEqual({ people: 5, sites: ['99acres'] });
  for (const x of ['p0_', 'p5', '<script>', null, 'p5_' + 'a'.repeat(300)]) expect(parsePick(x)).toBeNull();
});
