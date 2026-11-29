import { describe, expect, it } from 'vitest';
import { byDay, type TimelineLine } from './timeline';
import { kindOf } from './types';

describe('activity', () => {
  it('reads approvals, rejections and submissions from plain event text', () => {
    expect(kindOf('Sales manager approved quotation at 5% discount')).toBe('approval');
    expect(kindOf('Work order released to the shop floor')).toBe('approval');
    expect(kindOf('Discount sent back: too low')).toBe('rejection');
    expect(kindOf('QC failed, NCR raised')).toBe('rejection');
    expect(kindOf('PR-1004 submitted for approval')).toBe('submit');
    expect(kindOf('Rates updated')).toBe('step');
  });

  it('groups a timeline by day in the company time zone, newest first', () => {
    const line = (iso: string, id: string): TimelineLine => ({ id, at: new Date(iso), area: 'Sales', kind: 'step', text: id, ref: null, href: null, byId: null, by: null });
    // 20:00 UTC on the 1st is already the 2nd in India.
    const days = byDay([line('2026-12-02T10:00:00Z', 'a'), line('2026-12-01T20:00:00Z', 'b'), line('2026-12-01T10:00:00Z', 'c')], 'Asia/Kolkata');
    expect(days.map((d) => d.lines.map((l) => l.id))).toEqual([['a', 'b'], ['c']]);
    expect(days[0].day).toContain('2 December 2026');
  });
});
