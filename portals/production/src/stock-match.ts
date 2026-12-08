import type { StoreItem } from '@orbit/core/stock-bridge';

// Matching a typed material name to the store's stock items. The store issues by name and unit,
// so "MS Plate 10mm" must become the stock item "MS plate 10 mm" or it reads as "not in stock".
// Pure functions: used by the work order / material request forms and by the server on save.

/** Name without case, spaces or punctuation: "MS Plate-10mm" and "ms plate 10 mm" are the same. */
export const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** One entry per item name (production store first), with what each store holds. */
export interface StockChoice {
  name: string;
  unit: string;
  production: number | null;
  main: number | null;
}

export function stockChoices(items: StoreItem[]): StockChoice[] {
  const by = new Map<string, StockChoice>();
  for (const x of [...items].sort((a, b) => (a.store === b.store ? 0 : a.store === 'production' ? -1 : 1))) {
    const k = squash(x.name);
    if (!k) continue;
    const c = by.get(k) ?? { name: x.name, unit: x.unit, production: null, main: null };
    c[x.store] = (c[x.store] ?? 0) + x.available;
    by.set(k, c);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The stock item this name is, ignoring case, spaces and punctuation. */
export function sameStock(choices: StockChoice[], name: string): StockChoice | undefined {
  const k = squash(name);
  return k ? choices.find((c) => squash(c.name) === k) : undefined;
}

function distance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 3) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Stock items that look like this name (a typo, a missing word): up to three, closest first. */
export function nearStock(choices: StockChoice[], name: string): StockChoice[] {
  const k = squash(name);
  if (k.length < 3) return [];
  return choices
    .map((c) => {
      const s = squash(c.name);
      const d = distance(k, s);
      const close = d <= Math.max(1, Math.floor(Math.min(k.length, s.length) / 5)) || (Math.min(k.length, s.length) >= 4 && (s.includes(k) || k.includes(s)));
      return { c, d, close };
    })
    .filter((x) => x.close && x.d > 0)
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
    .map((x) => x.c);
}

/**
 * Lines with names written as in the store (same item, other spelling) and in its unit: the
 * store issues by name and unit, so a stock item always takes the store's unit.
 */
export function asStockNames<T extends { item: string; unit: string }>(items: StoreItem[], lines: T[]): T[] {
  const choices = stockChoices(items);
  return lines.map((l) => {
    const hit = sameStock(choices, l.item);
    return hit ? { ...l, item: hit.name, unit: hit.unit } : l;
  });
}
