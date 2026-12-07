import { and, asc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import {
  companyBilling,
  costRates,
  costSettings,
  memberships,
  procItems,
  procLines,
  procQuotes,
  procRequests,
  projectCostItems,
  projects,
  salesOrders,
  timesheetCosts,
  timesheetEntries,
  timesheets,
  users,
  type Tx,
} from '@orbit/db';
import { z } from 'zod';
import { audit } from './audit';
import { COST_CURRENCY_CODES } from './costing-currencies';
import { isNoLogin } from './no-login';
import { readPortalRoles } from './portal-roles';
import type { SessionContext } from './session';

// Project costing (migration 0048).
//   Labour:   hours on locked timesheets × each person's cost per hour (normal and overtime).
//             An engineer or manager fills a missing rate; a timesheet cannot lock without it.
//             The last rate shows again each week; change it only when the cost per hour changed.
//             Each locked week keeps the rate it locked at (migration 0049), so a new rate applies
//             from then on; a manager can choose to re-price weeks already locked.
//   Purchase: the value of every request that has a PO (awarded quote, or the estimate), before tax.
//   Other:    what the GM adds by hand: managers' and engineers' time, transport, hire, overheads.
// Every read here works before the migration has run (it reports "not ready" instead of failing).

type Who = Pick<SessionContext, 'companyId' | 'membershipId' | 'role'> & { requestId?: string };

const missing = (err: unknown) => {
  const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
  return code === '42P01' || code === '42703' || /cost_rates|project_cost_items|cost_settings|timesheet_costs|unit_cost/.test(String(err));
};

/** Runs a read that needs migration 0048 in a savepoint; `fallback` when it has not run. */
async function safe<T>(tx: Tx, fn: (sp: Tx) => Promise<T>, fallback: T): Promise<T> {
  try {
    return await tx.transaction((sp) => fn(sp as Tx));
  } catch (err) {
    if (missing(err)) return fallback;
    throw err;
  }
}

const r2 = (n: number) => Math.round(n * 100) / 100;

// ---- Who may do what ---------------------------------------------------------------------------

const MANAGERS = new Set(['project_manager', 'management', 'company_admin']);

async function productionRole(tx: Tx, who: Who) {
  return (await readPortalRoles(tx, 'production', [who.membershipId])).get(who.membershipId) ?? null;
}

/** Fill a rate nobody has set yet: engineers and managers. */
export async function canFillRates(tx: Tx, who: Who) {
  if (MANAGERS.has(who.role)) return true;
  return ['engineer', 'manager', 'gm', 'admin'].includes((await productionRole(tx, who)) ?? '');
}

/** Change a rate already set: managers only (and the GM, company admins). */
export async function canEditRates(tx: Tx, who: Who) {
  if (MANAGERS.has(who.role)) return true;
  return ['manager', 'gm', 'admin'].includes((await productionRole(tx, who)) ?? '');
}

/** Add costs by hand and read the full report: the GM and company admins. */
export const canSeeProjectCosts = (who: Pick<SessionContext, 'role'>) => who.role === 'management' || who.role === 'company_admin';

// ---- Rates -------------------------------------------------------------------------------------

export type Rate = { hourly: number; overtime: number };

/** Each person's rate; null when migration 0048 has not run. */
export async function ratesOf(tx: Tx, companyId: string, ids?: string[]): Promise<Map<string, Rate> | null> {
  if (ids && !ids.length) return new Map();
  return safe(
    tx,
    async (sp) => {
      const rows = await sp
        .select({ id: costRates.membershipId, hourly: costRates.hourly, overtime: costRates.overtime })
        .from(costRates)
        .where(and(eq(costRates.companyId, companyId), ...(ids ? [inArray(costRates.membershipId, ids)] : [])));
      return new Map(rows.map((r) => [r.id, { hourly: Number(r.hourly), overtime: Number(r.overtime) }]));
    },
    null,
  );
}

const rateInput = z.object({
  membershipId: z.uuid(),
  hourly: z.coerce.number().min(0.01, 'Enter the cost per hour').max(1_000_000),
  /** Blank: one and a half times the hourly cost. */
  overtime: z.coerce.number().min(0).max(1_000_000).optional(),
});

/**
 * Saves one person's cost per hour. A missing rate can be filled by an engineer or manager, or by
 * whoever is approving that person's timesheet (`approver`); changing a set rate needs a manager.
 */
export async function saveRate(tx: Tx, who: Who, raw: z.input<typeof rateInput>, opts: { approver?: boolean; repriceLocked?: boolean } = {}) {
  const input = rateInput.parse(raw);
  const [person] = await tx
    .select({ id: memberships.id, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.id, input.membershipId), eq(memberships.companyId, who.companyId)));
  if (!person) throw new Error('Person not found');
  const current = (await ratesOf(tx, who.companyId, [person.id]))?.get(person.id);
  // The approver of the person's week may fill or update it there; elsewhere a set rate needs a manager.
  if (!opts.approver && (current ? !(await canEditRates(tx, who)) : !(await canFillRates(tx, who)))) {
    throw new Error(current ? `Only a manager can change ${person.name}'s cost` : 'Only an engineer or manager can enter costs');
  }
  const rate = { hourly: r2(input.hourly), overtime: r2(input.overtime || input.hourly * 1.5) };
  if (current && current.hourly === rate.hourly && current.overtime === rate.overtime && !opts.repriceLocked) return rate;
  await tx
    .insert(costRates)
    .values({ companyId: who.companyId, membershipId: person.id, ...rate, setBy: who.membershipId })
    .onConflictDoUpdate({ target: [costRates.companyId, costRates.membershipId], set: { ...rate, setBy: who.membershipId, setAt: new Date() } });
  await audit(tx, {
    companyId: who.companyId,
    actorId: who.membershipId,
    action: 'costing.rate',
    entity: 'cost_rates',
    entityId: person.id,
    data: { summary: [`Cost of ${person.name}: ${rate.hourly} per hour, ${rate.overtime} per overtime hour${current ? ` (was ${current.hourly} / ${current.overtime})` : ''}${opts.repriceLocked ? ', also for weeks already locked' : ''}`] },
    requestId: who.requestId,
  });
  if (opts.repriceLocked) {
    if (!(await canEditRates(tx, who))) throw new Error('Only a manager can re-price weeks already locked');
    await safe(tx, (sp) => sp.update(timesheetCosts).set({ ...rate, setAt: new Date() }).where(and(eq(timesheetCosts.companyId, who.companyId), eq(timesheetCosts.membershipId, person.id))), undefined);
  }
  return rate;
}

/** When a week locks: keep the rate it locked at, so a later change applies from then on (no-op before migration 0049). */
export async function snapshotRate(tx: Tx, companyId: string, sheet: { id: string; membershipId: string }) {
  const rate = (await ratesOf(tx, companyId, [sheet.membershipId]))?.get(sheet.membershipId);
  if (!rate) return;
  await safe(
    tx,
    (sp) =>
      sp
        .insert(timesheetCosts)
        .values({ timesheetId: sheet.id, companyId, membershipId: sheet.membershipId, ...rate })
        .onConflictDoUpdate({ target: timesheetCosts.timesheetId, set: { ...rate, setAt: new Date() } }),
    undefined,
  );
}

/** The rate each locked week kept; empty before migration 0049. */
async function lockedRates(tx: Tx, companyId: string) {
  return safe(
    tx,
    async (sp) => {
      const rows = await sp.select({ id: timesheetCosts.timesheetId, hourly: timesheetCosts.hourly, overtime: timesheetCosts.overtime }).from(timesheetCosts).where(eq(timesheetCosts.companyId, companyId));
      return new Map(rows.map((r) => [r.id, { hourly: Number(r.hourly), overtime: Number(r.overtime) }]));
    },
    new Map<string, Rate>(),
  );
}

/** Thrown when a timesheet would lock without its person's cost (bulk approval skips these). */
export class CostRateNeeded extends Error {}

/** True when this person still needs a cost before their timesheet can lock (false before migration 0048). */
export async function needsRate(tx: Tx, companyId: string, personId: string) {
  const rates = await ratesOf(tx, companyId, [personId]);
  return !!rates && !rates.has(personId);
}

/** Before a timesheet locks: its person must have a cost (only once the costing migration has run). */
export async function requireRateToLock(tx: Tx, companyId: string, person: { id: string; name: string }) {
  if (await needsRate(tx, companyId, person.id)) {
    throw new CostRateNeeded(`Enter ${person.name}'s cost per hour before this week can be locked. It is needed for the project cost report.`);
  }
}

export type RatePerson = { id: string; name: string; title: string | null; role: string; crew: boolean; rate: Rate | null; lockedHours: number };

/** Cost rates page: everyone active, their rate, and the locked hours still waiting for one. */
export async function ratesBoard(tx: Tx, who: Who) {
  const rates = await ratesOf(tx, who.companyId);
  if (!rates) return { ready: false as const, people: [] as RatePerson[], canFill: false, canEdit: false };
  const people = await tx
    .select({ id: memberships.id, name: users.name, email: users.email, title: memberships.title, role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.companyId, who.companyId), eq(memberships.status, 'active')))
    .orderBy(asc(users.name));
  const hours = await tx
    .select({ id: timesheets.membershipId, h: sql<number>`coalesce(sum(${timesheets.totalHours}), 0)::float` })
    .from(timesheets)
    .where(and(eq(timesheets.companyId, who.companyId), eq(timesheets.status, 'locked')))
    .groupBy(timesheets.membershipId);
  const h = new Map(hours.map((x) => [x.id, x.h]));
  return {
    ready: true as const,
    canFill: await canFillRates(tx, who),
    canEdit: await canEditRates(tx, who),
    people: people.map((p): RatePerson => ({ id: p.id, name: p.name, title: p.title, role: p.role, crew: isNoLogin(p.email), rate: rates.get(p.id) ?? null, lockedHours: r2(h.get(p.id) ?? 0) })),
  };
}

// ---- Costs added by the GM ---------------------------------------------------------------------

const itemInput = z.object({
  projectId: z.uuid(),
  kind: z.enum(['manager', 'other']),
  label: z.string().trim().min(2, 'Say what the cost is for').max(120),
  amount: z.coerce.number().positive('Enter an amount').max(1_000_000_000),
});

export async function addCostItem(tx: Tx, who: Who, raw: z.input<typeof itemInput>) {
  if (!canSeeProjectCosts(who)) throw new Error('Only the GM can add project costs');
  const input = itemInput.parse(raw);
  const [p] = await tx.select({ code: projects.code }).from(projects).where(and(eq(projects.id, input.projectId), eq(projects.companyId, who.companyId)));
  if (!p) throw new Error('Project not found');
  const [row] = await tx
    .insert(projectCostItems)
    .values({ companyId: who.companyId, projectId: input.projectId, kind: input.kind, label: input.label, amount: r2(input.amount), addedBy: who.membershipId })
    .returning({ id: projectCostItems.id });
  await audit(tx, {
    companyId: who.companyId,
    actorId: who.membershipId,
    action: 'costing.item.add',
    entity: 'project_cost_items',
    entityId: row.id,
    data: { summary: [`${p.code}: ${input.label}, ${r2(input.amount)} (${input.kind === 'manager' ? 'manager cost' : 'other cost'})`] },
    requestId: who.requestId,
  });
  return row;
}

export async function removeCostItem(tx: Tx, who: Who, input: { id: string }) {
  if (!canSeeProjectCosts(who)) throw new Error('Only the GM can change project costs');
  const id = z.uuid().parse(input.id);
  const [row] = await tx.delete(projectCostItems).where(and(eq(projectCostItems.id, id), eq(projectCostItems.companyId, who.companyId))).returning();
  if (!row) throw new Error('Cost not found');
  await audit(tx, {
    companyId: who.companyId,
    actorId: who.membershipId,
    action: 'costing.item.remove',
    entity: 'project_cost_items',
    entityId: id,
    data: { summary: [`Removed ${row.label}, ${row.amount}`] },
    requestId: who.requestId,
  });
}

// ---- The report --------------------------------------------------------------------------------

export type CostItem = { id: string; kind: 'manager' | 'other'; label: string; amount: number; addedAt: string };
export type Pending = { kind: 'rate' | 'manager' | 'material'; text: string };

export type ProjectCost = {
  id: string;
  code: string;
  name: string;
  status: string;
  /** Sales order value, when the project came from a won order. */
  orderValue: number | null;
  hours: number;
  overtimeHours: number;
  labour: number;
  purchase: number;
  /** Production material issued to the project's work orders, at its cost per unit. */
  material: number;
  managerCost: number;
  otherCost: number;
  total: number;
  /** Order value minus total, when there is an order value. */
  margin: number | null;
  items: CostItem[];
  pending: Pending[];
};

export type CostReport = {
  ready: boolean;
  currency: string;
  projects: ProjectCost[];
  /** Purchase orders not tied to any project (general stores…). */
  unlinkedPurchase: number;
  totals: { labour: number; purchase: number; material: number; manager: number; other: number; total: number; orderValue: number; pending: number };
  /** People with locked hours and no cost yet (any project). */
  missingRates: { id: string; name: string; hours: number }[];
};

/**
 * Purchase value per project: requests with a PO, at the awarded quote (else the estimate), before
 * tax, plus main store stock issued to the project at its average cost. Requests raised by
 * Production are left out: that material goes into the production store at the price paid and is
 * counted once, as Production material, when it is issued to the work order.
 */
async function purchaseByProject(tx: Tx, companyId: string, byCode: Map<string, string>) {
  const reqs = await tx
    .select({ id: procRequests.id, header: procRequests.header, award: procRequests.awardQuoteId, poNo: procRequests.poNo, orderNo: salesOrders.number })
    .from(procRequests)
    .leftJoin(salesOrders, sql`${salesOrders.id}::text = ${procRequests.header}->>'_order'`)
    .where(and(eq(procRequests.companyId, companyId), ne(procRequests.stage, 'rejected'), sql`not (${procRequests.header} ? '_from')`));
  const out = new Map<string | null, number>();
  if (!reqs.length) return out;
  const ids = reqs.map((r) => r.id);
  const lines = await tx.select().from(procLines).where(inArray(procLines.requestId, ids)).orderBy(asc(procLines.sort));
  const awards = reqs.map((r) => r.award).filter((a): a is string => !!a);
  const quotes = awards.length ? await tx.select({ id: procQuotes.id, rates: procQuotes.rates }).from(procQuotes).where(inArray(procQuotes.id, awards)) : [];
  const rates = new Map(quotes.map((q) => [q.id, q.rates]));
  const itemIds = [...new Set(lines.filter((l) => l.reserveState === 'issued' && l.itemId).map((l) => l.itemId!))];
  const items = itemIds.length ? await tx.select({ id: procItems.id, avgCost: procItems.avgCost }).from(procItems).where(inArray(procItems.id, itemIds)) : [];
  const avg = new Map(items.map((i) => [i.id, Number(i.avgCost)]));
  for (const r of reqs) {
    const ls = lines.filter((l) => l.requestId === r.id);
    const q = r.award ? rates.get(r.award) : undefined;
    const bought = r.poNo ? ls.reduce((t, l, i) => t + Number(l.buyQty ?? l.qty) * Number(q ? (q[i] ?? 0) : l.estRate), 0) : 0;
    const fromStock = ls.reduce((t, l) => t + (l.reserveState === 'issued' && l.itemId ? Number(l.reservedQty) * (avg.get(l.itemId) ?? 0) : 0), 0);
    if (!bought && !fromStock) continue;
    const h = (r.header ?? {}) as { _project?: string };
    const projectId = h._project ?? (r.orderNo ? (byCode.get(r.orderNo.toLowerCase()) ?? null) : null);
    out.set(projectId, r2((out.get(projectId) ?? 0) + bought + fromStock));
  }
  return out;
}

/**
 * Production material issued to work orders, per project: quantity × the cost per unit it went out
 * at (else the item's current cost). A work order's project is the company project picked on it, or
 * the project of its sales order. Empty before migration 0050 or without Production.
 */
async function materialByProject(tx: Tx, companyId: string, byCode: Map<string, string>) {
  type Row = { project: string | null; orderNo: string | null; value: string | null; unpriced: string | number };
  const rows = await safe(
    tx,
    async (sp) => {
      const r = await sp.execute(sql`
        select w.fields->>'_project' as project, so.number as "orderNo",
               sum(i.qty * coalesce(i.unit_cost, s.unit_cost))::text as value,
               count(*) filter (where coalesce(i.unit_cost, s.unit_cost) is null and i.qty > 0) as unpriced
        from prod_issues i
        join prod_work_orders w on w.id = i.work_order_id
        join prod_materials m on m.id = i.material_id
        left join prod_stock s on s.company_id = i.company_id and lower(s.name) = lower(m.item) and lower(s.unit) = lower(m.unit)
        left join sales_orders so on so.id = w.sales_order_id
        where i.company_id = ${companyId}::uuid
        group by 1, 2`);
      return ((r as unknown as { rows?: Row[] }).rows ?? (r as unknown as Row[])) as Row[];
    },
    [] as Row[],
  );
  const value = new Map<string, number>();
  const unpriced = new Map<string, number>();
  for (const r of rows) {
    const id = r.project || (r.orderNo ? (byCode.get(r.orderNo.toLowerCase()) ?? null) : null);
    if (!id) continue;
    value.set(id, r2((value.get(id) ?? 0) + Number(r.value ?? 0)));
    unpriced.set(id, (unpriced.get(id) ?? 0) + Number(r.unpriced ?? 0));
  }
  return { value, unpriced };
}

/** The currency costs are entered and reported in: the one the GM chose, else the billing currency. */
export async function costCurrency(tx: Tx, companyId: string) {
  const chosen = await safe(tx, async (sp) => (await sp.select({ c: costSettings.currency }).from(costSettings).where(eq(costSettings.companyId, companyId)))[0]?.c ?? null, null);
  if (chosen) return chosen;
  const [billing] = await tx.select({ currency: companyBilling.currency }).from(companyBilling).where(eq(companyBilling.companyId, companyId));
  return billing?.currency ?? 'INR';
}

/** The GM picks the cost currency. Amounts already entered are not converted. */
export async function setCostCurrency(tx: Tx, who: Who, raw: { currency: string }) {
  if (!canSeeProjectCosts(who)) throw new Error('Only the GM can change the cost currency');
  const currency = String(raw.currency ?? '').toUpperCase();
  if (!COST_CURRENCY_CODES.has(currency)) throw new Error('Pick a currency from the list');
  const was = await costCurrency(tx, who.companyId);
  const saved = await safe(
    tx,
    async (sp) => {
      await sp
        .insert(costSettings)
        .values({ companyId: who.companyId, currency, updatedBy: who.membershipId })
        .onConflictDoUpdate({ target: costSettings.companyId, set: { currency, updatedBy: who.membershipId, updatedAt: new Date() } });
      return true;
    },
    false,
  );
  if (!saved) throw new Error('The currency option needs a database update. Ask your admin to run the latest migration.');
  await audit(tx, {
    companyId: who.companyId,
    actorId: who.membershipId,
    action: 'costing.currency',
    entity: 'cost_settings',
    entityId: who.companyId,
    data: { summary: [`Cost currency: ${currency} (was ${was})`] },
    requestId: who.requestId,
  });
  return { currency };
}

export async function projectCostReport(tx: Tx, who: Pick<SessionContext, 'companyId'>): Promise<CostReport> {
  const companyId = who.companyId;
  const currency = await costCurrency(tx, companyId);
  const empty: CostReport = { ready: false, currency, projects: [], unlinkedPurchase: 0, totals: { labour: 0, purchase: 0, material: 0, manager: 0, other: 0, total: 0, orderValue: 0, pending: 0 }, missingRates: [] };
  const rates = await ratesOf(tx, companyId);
  if (!rates) return empty;

  const projs = await tx.select().from(projects).where(eq(projects.companyId, companyId)).orderBy(asc(projects.code));
  const byCode = new Map(projs.map((p) => [p.code.toLowerCase(), p.id]));
  const orders = await tx.select({ number: salesOrders.number, value: salesOrders.value }).from(salesOrders).where(eq(salesOrders.companyId, companyId));
  const orderValue = new Map(orders.map((o) => [o.number.toLowerCase(), Number(o.value)]));

  // Locked hours per project and person; overtime shared over the week's projects by their hours.
  const hours = await tx
    .select({
      projectId: timesheetEntries.projectId,
      personId: timesheets.membershipId,
      sheetId: timesheets.id,
      hours: sql<number>`coalesce(sum(${timesheetEntries.hours}), 0)::float`,
      overtime: sql<number>`coalesce(sum(${timesheetEntries.hours} * ${timesheets.overtimeHours} / nullif(${timesheets.totalHours}, 0)), 0)::float`,
    })
    .from(timesheetEntries)
    .innerJoin(timesheets, eq(timesheets.id, timesheetEntries.timesheetId))
    .where(and(eq(timesheets.companyId, companyId), eq(timesheets.status, 'locked'), isNotNull(timesheetEntries.projectId)))
    .groupBy(timesheetEntries.projectId, timesheets.membershipId, timesheets.id);
  const kept = await lockedRates(tx, companyId);
  const purchase = await purchaseByProject(tx, companyId, byCode);
  const material = await materialByProject(tx, companyId, byCode);
  const items = await tx.select().from(projectCostItems).where(eq(projectCostItems.companyId, companyId)).orderBy(asc(projectCostItems.addedAt));

  const noRate = [...new Set(hours.filter((h) => !kept.has(h.sheetId) && !rates.has(h.personId)).map((h) => h.personId))];
  const names = noRate.length
    ? new Map(
        (
          await tx
            .select({ id: memberships.id, name: users.name })
            .from(memberships)
            .innerJoin(users, eq(users.id, memberships.userId))
            .where(inArray(memberships.id, noRate))
        ).map((p) => [p.id, p.name]),
      )
    : new Map<string, string>();

  const list: ProjectCost[] = [];
  for (const p of projs) {
    const hs = hours.filter((h) => h.projectId === p.id);
    let labour = 0;
    const unpriced = new Map<string, number>();
    for (const h of hs) {
      // The rate the week locked at; weeks locked before 0049 use the current rate.
      const rate = kept.get(h.sheetId) ?? rates.get(h.personId);
      if (!rate) {
        unpriced.set(h.personId, (unpriced.get(h.personId) ?? 0) + h.hours);
        continue;
      }
      labour += (h.hours - h.overtime) * rate.hourly + h.overtime * rate.overtime;
    }
    const own = items.filter((i) => i.projectId === p.id).map((i): CostItem => ({ id: i.id, kind: i.kind, label: i.label, amount: Number(i.amount), addedAt: i.addedAt.toISOString() }));
    const managerCost = r2(own.filter((i) => i.kind === 'manager').reduce((t, i) => t + i.amount, 0));
    const otherCost = r2(own.filter((i) => i.kind === 'other').reduce((t, i) => t + i.amount, 0));
    const buy = purchase.get(p.id) ?? 0;
    const mat = material.value.get(p.id) ?? 0;
    const matUnpriced = material.unpriced.get(p.id) ?? 0;
    const hoursTotal = r2(hs.reduce((t, h) => t + h.hours, 0));
    // A closed project with nothing booked is not worth a row.
    if (p.status !== 'active' && !hoursTotal && !buy && !mat && !own.length) continue;
    const total = r2(labour + buy + mat + managerCost + otherCost);
    const ov = orderValue.get(p.code.toLowerCase()) ?? null;
    const pending: Pending[] = [
      ...[...unpriced].map(([id, h]): Pending => ({ kind: 'rate', text: `${names.get(id) ?? 'Someone'}: ${r2(h)} h without a cost per hour` })),
      ...(hoursTotal > 0 && !own.some((i) => i.kind === 'manager') ? [{ kind: 'manager' as const, text: 'Manager and engineer cost not added yet' }] : []),
      ...(matUnpriced > 0 ? [{ kind: 'material' as const, text: `${matUnpriced} production material issue${matUnpriced === 1 ? '' : 's'} without a cost per unit (set it in Production stock)` }] : []),
    ];
    list.push({
      id: p.id,
      code: p.code,
      name: p.name,
      status: p.status,
      orderValue: ov,
      hours: hoursTotal,
      overtimeHours: r2(hs.reduce((t, h) => t + h.overtime, 0)),
      labour: r2(labour),
      purchase: buy,
      material: mat,
      managerCost,
      otherCost,
      total,
      margin: ov == null ? null : r2(ov - total),
      items: own,
      pending,
    });
  }
  list.sort((a, b) => b.total - a.total || a.code.localeCompare(b.code));
  const sum = (f: (p: ProjectCost) => number) => r2(list.reduce((t, p) => t + f(p), 0));
  const missingRates = noRate
    .map((id) => ({ id, name: names.get(id) ?? 'Someone', hours: r2(hours.filter((h) => h.personId === id && !kept.has(h.sheetId)).reduce((t, h) => t + h.hours, 0)) }))
    .sort((a, b) => b.hours - a.hours);
  return {
    ready: true,
    currency,
    projects: list,
    unlinkedPurchase: purchase.get(null) ?? 0,
    totals: {
      labour: sum((p) => p.labour),
      purchase: sum((p) => p.purchase),
      material: sum((p) => p.material),
      manager: sum((p) => p.managerCost),
      other: sum((p) => p.otherCost),
      total: sum((p) => p.total),
      orderValue: sum((p) => p.orderValue ?? 0),
      pending: list.reduce((t, p) => t + p.pending.length, 0),
    },
    missingRates,
  };
}
