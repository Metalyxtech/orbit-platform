import { expect, it } from 'vitest';
import { columnsOf } from './tower-plan';

const u = (unitNo: string, floor: number) => ({ unitNo, floor });
it('puts units above each other, also when one is missing', () => {
  const p = columnsOf([u('A-0201', 2), u('A-0203', 2), u('A-0101', 1), u('A-0102', 1), u('A-0103', 1)]);
  expect(p.floors).toEqual([1, 2]);
  expect(p.columns).toBe(3);
  expect(p.rows.get(2)!.map((r) => r.column)).toEqual([0, 2]);
});
it('goes in order when the numbers have no pattern', () => {
  const p = columnsOf([u('Rose', 1), u('Lily', 1), u('Iris', 2)]);
  expect(p.columns).toBe(2);
  expect(p.rows.get(1)!.map((r) => [r.unit.unitNo, r.column])).toEqual([['Lily', 0], ['Rose', 1]]);
});
it('copes with running numbers and no units', () => {
  expect(columnsOf([1, 2, 3, 4, 5, 6].map((n) => u(`V${n}`, Math.ceil(n / 2)))).columns).toBe(2);
  expect(columnsOf([])).toMatchObject({ floors: [], columns: 0 });
});
