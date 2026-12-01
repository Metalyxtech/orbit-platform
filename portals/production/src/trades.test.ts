import { describe, expect, it } from 'vitest';
import { pct, PROD_ROLES, WO_FLOW } from './config';
import { TRADES, tradeGroups, tradeOf, tradesFor } from './trades';

describe('trade forms', () => {
  it('have unique ids and the general fallback last', () => {
    expect(new Set(TRADES.map((t) => t.id)).size).toBe(TRADES.length);
    expect(TRADES.at(-1)!.id).toBe('general');
    expect(tradeOf('nope').id).toBe('general');
  });
  it.each(TRADES.map((t) => [t.name, t] as const))('%s is complete', (_, t) => {
    expect(t.fields.length).toBeGreaterThan(0);
    expect(new Set(t.fields.map((f) => f.id)).size).toBe(t.fields.length);
    for (const f of t.fields) if (f.type === 'select') expect(f.options?.length).toBeGreaterThan(1);
    expect(t.operations.length).toBeGreaterThan(2);
    expect(t.operations.some((o) => o.qc)).toBe(true);
    expect(t.checklist.length).toBeGreaterThan(1);
    expect(t.finalChecklist.length).toBeGreaterThan(1);
    expect(t.units).toContain(t.unit);
  });
});

describe('config', () => {
  it('has the shop-floor roles', () => {
    expect(PROD_ROLES.map((r) => r.id)).toEqual(['engineer', 'manager', 'supervisor', 'store', 'gm', 'admin']);
  });
  it('tracks a work order from draft to dispatch', () => {
    expect(WO_FLOW[0]).toBe('draft');
    expect(WO_FLOW.at(-1)).toBe('dispatched');
  });
  it('caps progress at 100%', () => {
    expect(pct(5, 10)).toBe(50);
    expect(pct(12, 10)).toBe(100);
    expect(pct(1, 0)).toBe(0);
  });
});

describe('trades by company type', () => {
  it('gives production companies only machining, moulding, press tool and general', () => {
    expect(tradesFor('production').map((t) => t.id)).toEqual(['prod_machining', 'moulding', 'press_tool', 'general']);
  });
  it('keeps every existing trade for manufacturing companies', () => {
    const ids = tradesFor('manufacturing').map((t) => t.id);
    expect(ids).toContain('steel');
    expect(ids).toContain('machining');
    expect(ids).not.toContain('moulding');
  });
  it('asks production trades for shop-floor measures with rejects', () => {
    for (const t of tradesFor('production').filter((x) => x.id !== 'general')) {
      expect(t.measures?.some((m) => m.id === 'rejected')).toBe(true);
      expect(t.operations.some((o) => o.qc)).toBe(true);
    }
  });
});

describe('several kinds of work', () => {
  it('has a rebar cutting and bending form for manufacturing companies', () => {
    const rebar = TRADES.find((t) => t.id === 'rebar');
    expect(rebar?.name).toBe('Rebar cutting & bending');
    expect(tradesFor('manufacturing').map((t) => t.id)).toEqual(expect.arrayContaining(['steel', 'rebar']));
    expect(rebar?.operations.some((o) => o.qc)).toBe(true);
    expect(rebar?.fields.find((f) => f.required)?.id).toBe('bbs');
  });

  it('offers every trade, own company type first, so a company can mix them', () => {
    const groups = tradeGroups('production');
    expect(groups.map((g) => g.type)).toEqual(['production', 'manufacturing']);
    expect(groups.flatMap((g) => g.trades).length).toBe(TRADES.length);
    expect(tradeGroups('manufacturing')[0].trades.some((t) => t.id === 'rebar')).toBe(true);
  });
});
