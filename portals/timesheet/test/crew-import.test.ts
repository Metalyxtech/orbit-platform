import { describe, expect, it } from 'vitest';
import { cellDate, cellHours, checkDrafts, draftHours, readCrewSheet, type CrewImportContext } from '../src/crew-import';

const ctx: CrewImportContext = {
  dates: ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'],
  workers: [
    { membershipId: 'a', name: 'Ravi Kumar', code: 'E101', editable: true },
    { membershipId: 'b', name: 'Sunil P Nair', code: null, editable: true },
    { membershipId: 'c', name: 'Joseph Mathew', code: 'E103', editable: false },
  ],
  projects: [{ id: 'p1', code: 'P-100', name: 'Plant shutdown' }],
  costCodes: [
    { id: 'k1', projectId: 'p1', code: 'WLD', name: 'Welding' },
    { id: 'k2', projectId: 'p9', code: 'FAB', name: 'Fabrication' },
  ],
  stepHours: 0.25,
  requireCostCode: false,
};

describe('cells', () => {
  it('reads dates and hours in common forms', () => {
    expect(cellDate('01/12/2026')).toBe('2026-12-01');
    expect(cellDate('2026-12-01')).toBe('2026-12-01');
    expect(cellDate('1-Dec-2026')).toBe('2026-12-01');
    expect(cellDate(new Date(Date.UTC(2026, 11, 1)))).toBe('2026-12-01');
    expect(cellDate(46357)).toBe('2026-12-01');
    expect(cellHours('8:30')).toBe(8.5);
    expect(cellHours('7,5')).toBe(7.5);
    expect(cellHours('9 h')).toBe(9);
    expect(cellHours(0.5)).toBe(12);
    expect(cellHours('')).toBe(0);
    expect(cellHours('abc')).toBeNull();
  });
});

describe('readCrewSheet', () => {
  it('reads a week grid, matching by code, then by name ignoring middle initials', () => {
    const r = readCrewSheet(
      [
        ['Crew sheet week 49'],
        ['Emp code', 'Worker', 'Project', 'Cost code', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        ['E101', 'R Kumar', 'P-100', 'WLD', 8, 8, 8, 8, 8, 4, ''],
        ['', 'Sunil Nair', 'Plant shutdown', '', 9, '8:30', '', '', '', '', ''],
        ['', 'Unknown Man', '', '', 8, '', '', '', '', '', ''],
      ],
      ctx,
    );
    expect(r.problems).toEqual([]);
    expect(r.layout).toBe('week');
    expect(r.drafts.map((d) => [d.membershipId, d.projectId, d.costCodeId])).toEqual([
      ['a', 'p1', 'k1'],
      ['b', 'p1', ''],
      ['', '', ''],
    ]);
    expect(r.drafts[1].hours.slice(0, 2)).toEqual(['9', '8.5']);
    const check = checkDrafts(r.drafts, ctx);
    expect(check.get(r.drafts[0].id)?.errors).toEqual([]);
    expect(check.get(r.drafts[0].id)?.total).toBe(44);
    expect(check.get(r.drafts[2].id)?.errors[0]).toMatch(/not in this crew/);
  });

  it('reads a daily log and adds the days up per worker', () => {
    const r = readCrewSheet(
      [
        ['Date', 'Name', 'Hours', 'Project'],
        ['30/11/2026', 'Ravi Kumar', 8, 'P-100'],
        ['01/12/2026', 'Ravi Kumar', 7.5, 'P-100'],
        ['01/12/2026', 'Ravi Kumar', 1, 'P-100'],
        ['10/12/2026', 'Ravi Kumar', 8, 'P-100'],
      ],
      ctx,
    );
    expect(r.layout).toBe('daily');
    expect(r.drafts).toHaveLength(1);
    expect(r.drafts[0].hours.slice(0, 2)).toEqual(['8', '8.5']);
    expect(r.notes[0]).toMatch(/1 row is dated outside/);
  });

  it('reads our own template, whose day headers carry the date', () => {
    const r = readCrewSheet(
      [
        ['Employee code', 'Worker', 'Project', 'Cost code', 'Mon 2026-11-30', 'Tue 2026-12-01', 'Wed 2026-12-02', 'Thu 2026-12-03', 'Fri 2026-12-04', 'Sat 2026-12-05', 'Sun 2026-12-06'],
        ['E101', 'Ravi Kumar', 'P-100', 'WLD', 8, 8, undefined, undefined, undefined, undefined, 6],
      ],
      ctx,
    );
    expect(r.problems).toEqual([]);
    expect(r.drafts[0].hours).toEqual(['8', '8', '', '', '', '', '6']);
  });

  it('says what is wrong with a file it cannot read', () => {
    expect(readCrewSheet([['a', 'b']], ctx).problems[0]).toMatch(/No header row/);
    expect(readCrewSheet([['Worker', 'Remarks']], ctx).problems[0]).toMatch(/No day columns/);
  });
});

describe('checkDrafts', () => {
  it('flags locked weeks, duplicates, bad hours and a cost code of another project', () => {
    const base = {
      line: 2,
      source: '',
      fileName: '',
      fileCode: '',
      projectId: 'p1',
      costCodeId: '',
      hours: ['8', '', '', '', '', '', ''],
    };
    const drafts = [
      { ...base, id: 1, membershipId: 'c' },
      { ...base, id: 2, membershipId: 'a' },
      {
        ...base,
        id: 3,
        membershipId: 'a',
        hours: ['25', 'x', '', '', '', '', ''],
      },
      { ...base, id: 4, membershipId: 'b', costCodeId: 'k2' },
    ];
    const c = checkDrafts(drafts, ctx);
    expect(c.get(1)?.errors[0]).toMatch(/already submitted/);
    expect(c.get(2)?.errors[0]).toMatch(/more than one row/);
    expect(c.get(3)?.errors.join(' ')).toMatch(/outside 0–24.*not a number/);
    expect(c.get(4)?.errors[0]).toMatch(/another project/);
    expect(
      draftHours(
        {
          ...base,
          id: 5,
          membershipId: 'a',
          hours: ['8.1', '', '', '', '', '', ''],
        },
        0.25,
      )[0],
    ).toBe(8);
  });
});
