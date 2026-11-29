import { describe, expect, it } from 'vitest';
import { crewRow, doubleEntries } from '../src/server/crew';

const days = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];
const row = (key: string, hours: number[]) => ({ key, hours });

describe('crew sheet double entry', () => {
  it('gives each supervisor their own row on the worker’s timesheet', () => {
    expect(crewRow('a')).toBe('crew:a');
    expect(crewRow('a')).not.toBe(crewRow('b'));
  });

  it('flags a day two supervisors both entered', () => {
    const clashes = doubleEntries([row(crewRow('rahul'), [0, 8, 8, 0, 0, 0, 0]), row(crewRow('sreeja'), [0, 8, 0, 0, 0, 0, 0])], days);
    expect(clashes).toHaveLength(1);
    expect(clashes[0].date).toBe('2026-12-07');
    expect(clashes[0].by).toEqual([
      { source: 'rahul', hours: 8 },
      { source: 'sreeja', hours: 8 },
    ]);
  });

  it('flags a supervisor and the worker entering the same day', () => {
    expect(doubleEntries([row(crewRow('rahul'), [0, 8, 0, 0, 0, 0, 0]), row('r1', [0, 4, 0, 0, 0, 0, 0])], days)).toHaveLength(1);
  });

  it('does not flag different days, or a worker’s own rows for two projects', () => {
    expect(doubleEntries([row(crewRow('rahul'), [0, 8, 0, 0, 0, 0, 0]), row(crewRow('sreeja'), [0, 0, 8, 0, 0, 0, 0])], days)).toEqual([]);
    expect(doubleEntries([row('r1', [0, 4, 0, 0, 0, 0, 0]), row('r2', [0, 4, 0, 0, 0, 0, 0])], days)).toEqual([]);
  });
});
