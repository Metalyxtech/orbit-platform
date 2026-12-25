type Placed = { floor: number; unitNo: string };
/**
 * Where each unit of a tower stands. Units above each other share a column, read from the end of
 * the unit number (A-0304 and A-0404 are both "04"); numbers without that pattern go in order.
 */
export function columnsOf<U extends Placed>(units: U[]) {
  const floors = [...new Set(units.map((u) => u.floor))].sort((a, b) => a - b);
  const end = (u: U) => /(\d{1,2})\D*$/.exec(u.unitNo)?.[1].padStart(2, '0') ?? '';
  const byFloor = floors.map((f) => units.filter((u) => u.floor === f).sort((a, b) => a.unitNo.localeCompare(b.unitNo, 'en', { numeric: true })));
  const most = Math.max(0, ...byFloor.map((r) => r.length));
  const ends = [...new Set(units.map(end))].sort();
  const lined = !ends.includes('') && ends.length <= most * 2 && byFloor.every((r) => new Set(r.map(end)).size === r.length);
  return {
    floors,
    columns: lined ? ends.length : most,
    rows: new Map(byFloor.map((r, i) => [floors[i], r.map((unit, k) => ({ unit, column: lined ? ends.indexOf(end(unit)) : k }))])),
  };
}
