// Which portals each plan bundle includes: plain data, safe to use in the browser (Plan and billing,
// quote panels). The rules that open or lock portals from the company's subscription are in plan-portals.ts.

/** Portals in each fixed plan bundle. The bundle ids are stored in plan ids and never change. */
export const BUNDLE_PORTALS = {
  timesheet: ['timesheet'],
  purchase: ['procurement'],
  sales: ['sales'],
  production: ['production'],
  quality: ['quality'],
  hr: ['hr'],
  both: ['timesheet', 'procurement'],
  timesheet_sales: ['timesheet', 'sales'],
  timesheet_production: ['timesheet', 'production'],
  timesheet_quality: ['timesheet', 'quality'],
  purchase_sales: ['procurement', 'sales'],
  purchase_production: ['procurement', 'production'],
  purchase_quality: ['procurement', 'quality'],
  sales_production: ['sales', 'production'],
  sales_quality: ['sales', 'quality'],
  production_quality: ['production', 'quality'],
  factory: ['sales', 'procurement', 'production', 'quality'],
  complete: ['timesheet', 'sales', 'procurement', 'production', 'quality'],
  complete_hr: ['timesheet', 'hr', 'sales', 'procurement', 'production', 'quality'],
  hr_timesheet: ['timesheet', 'hr'],
  all: ['timesheet', 'procurement', 'sales'],
} satisfies Record<string, string[]>;

/** Portals sold one by one (they can be mixed: "mix-hr-quality-sales"). */
export const SINGLE_PORTALS = ['timesheet', 'procurement', 'sales', 'production', 'quality', 'hr'];

/** Portals of a mix bundle id ("mix-procurement-sales", portal ids sorted), or undefined. */
export function mixBundlePortals(id: string): string[] | undefined {
  if (!id.startsWith('mix-')) return undefined;
  const portals = id.slice(4).split('-');
  const ok = portals.length >= 2 && portals.every((p) => SINGLE_PORTALS.includes(p)) && new Set(portals).size === portals.length && [...portals].sort().join('-') === id.slice(4);
  return ok ? portals : undefined;
}

/**
 * Portals a stored plan id includes ("factory_users", "both_growth", "mix-hr-sales_users").
 * null: no limit (a custom deal, or a plan id this version does not know).
 */
export function planPortals(planId: string): string[] | null {
  if (planId === 'custom') return null;
  const cut = planId.lastIndexOf('_');
  const bundle = cut > 0 ? planId.slice(0, cut) : planId;
  const fixed = (BUNDLE_PORTALS as Record<string, string[]>)[bundle];
  return fixed ? [...fixed] : (mixBundlePortals(bundle) ?? null);
}
