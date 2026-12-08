import { describe, expect, it } from 'vitest';
import { asStockNames, nearStock, sameStock, stockChoices } from './stock-match';

const items = [
  { name: 'MS plate 10 mm', unit: 'kg', available: 1200, store: 'production' as const },
  { name: 'MS Plate 10mm', unit: 'kg', available: 300, store: 'main' as const },
  { name: 'ISMB 200', unit: 'kg', available: 850, store: 'production' as const },
  { name: 'Welding rod E6013', unit: 'box', available: 0, store: 'production' as const },
];

describe('material names against store stock', () => {
  const choices = stockChoices(items);
  it('lists each item once, production store name first, with both stores', () => {
    expect(choices.map((c) => c.name)).toEqual(['ISMB 200', 'MS plate 10 mm', 'Welding rod E6013']);
    expect(choices.find((c) => c.name === 'MS plate 10 mm')).toMatchObject({ production: 1200, main: 300 });
  });
  it('treats case, spaces and punctuation as the same item', () => {
    expect(sameStock(choices, 'ms PLATE-10mm')?.name).toBe('MS plate 10 mm');
    expect(sameStock(choices, 'MS plate 12 mm')).toBeUndefined();
  });
  it('finds look-alikes for typos and missing words', () => {
    expect(nearStock(choices, 'MS plat 10 mm').map((c) => c.name)).toEqual(['MS plate 10 mm']);
    expect(nearStock(choices, 'Welding rod').map((c) => c.name)).toEqual(['Welding rod E6013']);
    expect(nearStock(choices, 'ISMB 200')).toEqual([]);
    expect(nearStock(choices, 'Paint primer')).toEqual([]);
  });
  it('saves a stock item as the store writes it, in its unit', () => {
    expect(asStockNames(items, [{ item: 'ms plate 10mm', unit: 'nos', qty: 5 }, { item: 'Bolts M16', unit: 'nos', qty: 40 }])).toEqual([
      { item: 'MS plate 10 mm', unit: 'kg', qty: 5 },
      { item: 'Bolts M16', unit: 'nos', qty: 40 },
    ]);
  });
});
