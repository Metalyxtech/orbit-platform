import { expect, it } from 'vitest';
import { columnsOf, frontOf, layoutOf, layTower } from './tower';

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
const two = { type: '2BHK', area: 1150 }, three = { type: '3BHK', area: 1650 };
const plan = { tower: 'A', frontFacing: 'East', backFacing: 'West', skip: ['2:3'], floors: [{ from: 1, to: 2, front: [two, two], back: [three] }, { from: 3, to: 3, front: [three], back: [three] }] };
it('puts 2BHK and 3BHK on the two sides of one floor', () => {
  const t = layTower(plan);
  expect(t.map((x) => `${x.unitNo} ${x.type} ${x.facing}`)).toEqual(['A-0101 2BHK East', 'A-0102 2BHK East', 'A-0103 3BHK West', 'A-0201 2BHK East', 'A-0202 2BHK East', 'A-0301 3BHK East', 'A-0303 3BHK West']);
  // The 3D building reads the same sides back, also when they are not the same size.
  expect(frontOf(columnsOf(t))).toBe(2);
});
it('copies a tower that exists', () => {
  expect(layoutOf(layTower({ ...plan, skip: [] }))).toEqual({ floors: plan.floors, frontFacing: 'East', backFacing: 'West' });
});
it('knows one row, and halves a floor when the directions do not tell', () => {
  const row = (faces: string[]) => frontOf(columnsOf(faces.map((facing, i) => ({ unitNo: `A-010${i + 1}`, floor: 1, facing }))));
  expect(row(['East', 'East', 'East'])).toBe(3);
  expect(row(['East', 'West', 'East', 'West'])).toBe(2);
  expect(row(['', '', '', ''])).toBe(2);
});
it('makes nothing while a floor is still being typed', () => {
  expect(layTower({ ...plan, floors: [{ from: '', to: '', front: [], back: [] }, { from: 5, to: 2, front: [two], back: [] }] })).toEqual([]);
});
