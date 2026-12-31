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

/**
 * How many of a tower's columns stand on the front side; the rest are across the corridor. The
 * direction the units face tells: one direction is one row, two in a row are the two sides.
 */
export function frontOf<U extends Placed & { facing?: string | null }>(p: ReturnType<typeof columnsOf<U>>) {
  const faces: string[] = [];
  for (const row of p.rows.values()) for (const { unit, column } of row) faces[column] ??= unit.facing ?? '';
  const turns = faces.map((f, i) => i).filter((i) => i > 0 && faces[i] !== faces[i - 1]);
  if (faces.length && faces.every(Boolean) && turns.length < 2) return turns[0] ?? p.columns;
  return p.columns > 2 ? Math.ceil(p.columns / 2) : p.columns;
}

export interface Flat { type: string; area: number | string }
/** Floors that look the same: what is on the front side and what is across the corridor. */
export interface Floors { from: number | string; to: number | string; front: Flat[]; back: Flat[] }
export interface TowerPlan { tower: string; frontFacing: string; backFacing: string; floors: Floors[]; skip: string[] }

const pad = (n: number) => String(n).padStart(2, '0');
/**
 * Every unit of a planned tower. The page draws this and the server saves it. The back side starts
 * after the widest front, so a number stands in the same place on every floor.
 */
export function layTower(v: TowerPlan) {
  const start = Math.max(0, ...v.floors.map((f) => f.front.length)), skip = new Set(v.skip);
  return v.floors.flatMap((g) => {
    const from = Number(g.from), to = Math.min(Number(g.to), from + 200);
    return Array.from({ length: Math.max(0, to - from + 1) || 0 }, (_, k) => from + k).flatMap((floor) => [
      ...g.front.map((u, i) => ({ ...u, no: i + 1, back: false, facing: v.frontFacing })),
      ...g.back.map((u, i) => ({ ...u, no: start + i + 1, back: true, facing: v.backFacing })),
    ].map((u) => ({ ...u, floor, unitNo: `${v.tower}-${pad(floor)}${pad(u.no)}` })));
  }).filter((u) => !skip.has(`${u.floor}:${u.no}`));
}

/** The plan of a tower that exists, to make another one like it. */
export function layoutOf<U extends Placed & Flat & { facing: string | null }>(units: U[]) {
  const p = columnsOf(units), front = frontOf(p), floors: Floors[] = [];
  const same = (a: Flat[], b: Flat[]) => a.length === b.length && a.every((x, i) => x.type === b[i].type && x.area === b[i].area);
  for (const floor of p.floors) {
    const row = p.rows.get(floor)!, side = (back: boolean) => row.filter((r) => r.column >= front === back).map(({ unit }) => ({ type: unit.type, area: unit.area }));
    const now = { front: side(false), back: side(true) }, last = floors.at(-1);
    if (last && last.to === floor - 1 && same(last.front, now.front) && same(last.back, now.back)) last.to = floor;
    else floors.push({ from: floor, to: floor, ...now });
  }
  const face = (back: boolean) => [...p.rows.values()].flat().find((r) => r.column >= front === back)?.unit.facing ?? '';
  return { floors, frontFacing: face(false), backFacing: face(true) };
}
