import { describe, expect, it } from 'vitest';
import { guessMapping, normaliseUnit, parseNumber, readStockRows, stockColumns } from '../src/stock-import';

describe('opening stock import', () => {
  it('has the right template columns per store', () => {
    expect(stockColumns('purchase').map((c) => c.field)).toEqual(['code', 'name', 'category', 'unit', 'qty', 'unitCost', 'reorderLevel', 'location']);
    expect(stockColumns('production').map((c) => c.field)).toEqual(['name', 'unit', 'qty', 'unitCost', 'location']);
    expect(stockColumns('purchase', true).at(-1)?.field).toBe('store');
  });

  it('matches the company’s own column names', () => {
    const m = guessMapping(['Sl No', 'Material Description', 'UOM', 'Closing Stock', 'Rate (₹)', 'Rack'], stockColumns('purchase'));
    expect(m).toEqual({ name: 1, unit: 2, qty: 3, unitCost: 4, location: 5 });
  });

  it('tidies units and numbers', () => {
    expect(normaliseUnit('Kgs')).toBe('kg');
    expect(normaliseUnit('PCS')).toBe('nos');
    expect(normaliseUnit('Tonnes')).toBe('MT');
    expect(normaliseUnit('Rmt')).toBe('m');
    expect(normaliseUnit('bundle')).toBe('bundle');
    expect(parseNumber('1,250.50')).toBe(1250.5);
    expect(parseNumber('₹ 68.5')).toBe(68.5);
    expect(parseNumber(12)).toBe(12);
    expect(parseNumber('abc')).toBeNull();
    expect(parseNumber('1250,5')).toBe(1250.5);
    expect(parseNumber('1,25,000')).toBe(125000);
    expect(parseNumber('12 kg')).toBe(12);
  });

  it('reads good rows and explains bad ones by row number', () => {
    const sheet = [
      ['Item code', 'Item name', 'Unit', 'Opening quantity', 'Store'],
      ['ms-pl-10', 'MS plate 10 mm', 'Kgs', '1,250', ''],
      ['WR-3', 'Welding rod 3.15', 'box', 12, 'Production store'],
      [null, null, null, null, null],
      ['X1', '', 'kg', 'ten', 'Somewhere'],
      ['MS-PL-10', 'MS plate again', 'kg', 5, 'main'],
    ];
    const m = guessMapping(sheet[0], stockColumns('purchase', true));
    const { rows, problems } = readStockRows(sheet, m, 'purchase', true);
    expect(rows.map((r) => [r.line, r.code, r.unit, r.qty, r.store])).toEqual([
      [2, 'MS-PL-10', 'kg', 1250, 'main'],
      [3, 'WR-3', 'box', 12, 'production'],
    ]);
    expect(problems).toEqual([
      {
        line: 5,
        messages: ['Item name is empty', 'Opening quantity is not a number', 'Store must be "Main store" or "Production store"'],
      },
      { line: 6, messages: ['Item code MS-PL-10 is already on row 2'] },
    ]);
  });
});

describe('CSV files', () => {
  it('reads quoted cells, commas inside quotes and semicolon files', async () => {
    const { parseCsv } = await import('../src/stock-import');
    expect(parseCsv('﻿Item name,Unit,Qty\r\n"Plate, 10 mm",kg,"1,250"\r\n"Rod ""A""",box,12\n')).toEqual([
      ['Item name', 'Unit', 'Qty'],
      ['Plate, 10 mm', 'kg', '1,250'],
      ['Rod "A"', 'box', '12'],
    ]);
    expect(parseCsv('Name;Unit;Qty\nPlate;kg;1250,5')).toEqual([
      ['Name', 'Unit', 'Qty'],
      ['Plate', 'kg', '1250,5'],
    ]);
  });
});

describe('duplicates', () => {
  it('catches the same item with different codes or capitals, per store', async () => {
    const { duplicateProblems } = await import('../src/stock-import');
    const rows = [
      { line: 2, code: 'WR-315', name: 'Welding rod E6013 3.15 mm', unit: 'box', store: 'production' as const },
      { line: 3, code: 'WR-32', name: 'welding rod  E6013 3.15 mm', unit: 'Boxes', store: 'production' as const },
      { line: 4, code: 'WR-40', name: 'Welding rod E6013 3.15 mm', unit: 'box', store: 'main' as const },
    ];
    const p = duplicateProblems(rows);
    expect(p.map((x) => x.line)).toEqual([3]);
    expect(p[0].messages[0]).toMatch(/^Same item as row 2/);
  });
});
