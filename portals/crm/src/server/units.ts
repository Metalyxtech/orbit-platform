import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@orbit/core';
import { crmBookings, crmDiscounts, crmLeads, crmProjects, crmUnits, type Tx } from '@orbit/db';
import { costSheet, DEFAULT_PLAN, fillTemplate, isBoss, listPrice, planTotal, unitStatus, waLink, type CrmRole } from '../config';
import { layTower } from '../tower';
import { inProjects, myAccess, saleAccess } from './access';
import { marketOf, isDuplicate, lockLead, log, myRole, names, requireRole, settings, touched } from './shared';

/** The projects this person works with. */
export const projects = async (tx: Tx, ctx: SessionContext) => tx.select().from(crmProjects).where(and(eq(crmProjects.companyId, ctx.companyId), inProjects(await myAccess(tx, ctx), crmProjects.id))).orderBy(asc(crmProjects.createdAt));

const money = z.coerce.number().min(0).max(1e11);
const projectInput = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(2, 'Name the project').max(120),
  location: z.string().trim().max(160).default(''),
  reraNo: z.string().trim().max(80).default(''),
  possession: z.string().trim().max(60).default(''),
  rate: money, floorRise: money, parkingPrice: money, amenitiesPrice: money,
  plan: z.array(z.object({ name: z.string().trim().min(2, 'Name every payment stage').max(120), pct: z.coerce.number().positive('Every stage needs a percentage').max(100) })).min(1).max(30).default(DEFAULT_PLAN),
  active: z.boolean().default(true),
});
export async function saveProject(tx: Tx, ctx: SessionContext, raw: z.input<typeof projectInput>) {
  requireRole(await myRole(tx, ctx), 'admin');
  const { id, ...v } = projectInput.parse(raw);
  if (planTotal(v.plan) !== 100) throw new Error(`Payment stages add up to ${planTotal(v.plan)}%. They must add up to 100%.`);
  try {
    return await tx.transaction(async (sp) => {
      if (id) {
        const [r] = await sp.update(crmProjects).set(v).where(and(eq(crmProjects.companyId, ctx.companyId), eq(crmProjects.id, id))).returning({ id: crmProjects.id });
        if (!r) throw new Error('Project not found');
        return r;
      }
      return (await sp.insert(crmProjects).values({ ...v, companyId: ctx.companyId }).returning({ id: crmProjects.id }))[0];
    });
  } catch (err) {
    if (isDuplicate(err)) throw new Error('A project with this name already exists');
    throw err;
  }
}

const facing = z.string().trim().max(30).default('');
const flats = z.array(z.object({ type: z.string().trim().min(1, 'Choose the type of every unit').max(40), area: z.coerce.number().positive('Enter the area of every unit').max(1e6) })).max(90);
const floorNo = z.coerce.number().int().min(0).max(200, 'Use floors 0 to 200');
const towerInput = z.object({
  projectId: z.uuid(),
  tower: z.string().trim().min(1, 'Enter the tower or block').max(12).regex(/^[\w -]+$/, 'Use letters and numbers for the tower'),
  frontFacing: facing, backFacing: facing,
  floors: z.array(z.object({ from: floorNo, to: floorNo, front: flats, back: flats })).min(1).max(60),
  /** Places without a unit, as floor:number. */
  skip: z.array(z.string().max(12)).max(1500).default([]),
});
/** Makes a whole tower at once, from the same plan the page draws. Units that exist are kept. */
export async function addTower(tx: Tx, ctx: SessionContext, raw: z.input<typeof towerInput>) {
  requireRole(await myRole(tx, ctx), 'admin');
  const v = towerInput.parse(raw);
  const sorted = [...v.floors].sort((a, b) => a.from - b.from);
  if (sorted.some((f) => f.to < f.from)) throw new Error('The last floor must be above the first');
  if (sorted.some((f, i) => i > 0 && f.from <= sorted[i - 1].to)) throw new Error('A floor is in two layouts. Change the floor numbers.');
  if (v.floors.some((f) => f.front.length + f.back.length > 90)) throw new Error('Add up to 90 units on one floor');
  await ownProject(tx, ctx, v.projectId);
  const made = layTower(v);
  if (!made.length) throw new Error('Add the units on one floor');
  if (made.length > 1500) throw new Error('Add up to 1,500 units at a time');
  const rows = await tx.insert(crmUnits).values(made.map((u) => ({ companyId: ctx.companyId, projectId: v.projectId, tower: v.tower, floor: u.floor, unitNo: u.unitNo, type: u.type, area: Number(u.area), facing: u.facing || null }))).onConflictDoNothing().returning({ id: crmUnits.id });
  return { added: rows.length, kept: made.length - rows.length };
}

async function ownProject(tx: Tx, ctx: SessionContext, id: string) {
  const [p] = await tx.select().from(crmProjects).where(and(eq(crmProjects.companyId, ctx.companyId), eq(crmProjects.id, id), inProjects(await myAccess(tx, ctx), crmProjects.id)));
  if (!p) throw new Error('Project not found');
  return p;
}

/** Everything on the page where the admin sets up one project. */
export async function setup(tx: Tx, ctx: SessionContext, id: string) {
  requireRole(await myRole(tx, ctx), 'admin');
  const project = z.uuid().safeParse(id).success ? (await projects(tx, ctx)).find((p) => p.id === id) : undefined;
  if (!project) return null;
  const rows = await tx.select().from(crmUnits).where(and(eq(crmUnits.companyId, ctx.companyId), eq(crmUnits.projectId, id))).orderBy(asc(crmUnits.tower), asc(crmUnits.unitNo));
  return { project, units: rows.map((u) => ({ id: u.id, tower: u.tower, floor: u.floor, unitNo: u.unitNo, type: u.type, area: u.area, facing: u.facing, price: u.price, status: unitStatus(u), list: listPrice(u, project) })) };
}
export type Setup = NonNullable<Awaited<ReturnType<typeof setup>>>;

const picked = { projectId: z.uuid(), ids: z.array(z.uuid()).min(1, 'Choose the units first').max(5000) };
/** The chosen units, locked in one order so two people changing many units never wait for each other. */
const lockUnits = (tx: Tx, ctx: SessionContext, v: { projectId: string; ids: string[] }) =>
  tx.select().from(crmUnits).where(and(eq(crmUnits.companyId, ctx.companyId), eq(crmUnits.projectId, v.projectId), inArray(crmUnits.id, v.ids))).orderBy(asc(crmUnits.id)).for('update');

const changeInput = z.object({
  ...picked,
  type: z.string().trim().max(40).default(''),
  area: z.union([z.literal(''), z.coerce.number().positive('Enter an area above zero').max(1e6)]).default(''),
  facing,
  sale: z.enum(['', 'open', 'closed']).default(''),
  /** project: from the project's rate. rate: per sq ft. fixed: one price. percent and amount: more or less than now. */
  price: z.object({ how: z.enum(['project', 'rate', 'fixed', 'percent', 'amount']), value: z.coerce.number().min(-1e11).max(1e11).default(0) }).nullable().default(null),
});
/** Changes many units at once. Sold units stay as they are: their price is in the booking. */
export async function changeUnits(tx: Tx, ctx: SessionContext, raw: z.input<typeof changeInput>) {
  requireRole(await myRole(tx, ctx), 'admin');
  const v = changeInput.parse(raw);
  const p = await ownProject(tx, ctx, v.projectId);
  if (!v.type && v.area === '' && !v.facing && !v.sale && !v.price) throw new Error('Choose what to change');
  if (v.price && ['rate', 'fixed'].includes(v.price.how) && v.price.value <= 0) throw new Error('Enter a price above zero');
  const all = await lockUnits(tx, ctx, v);
  const rows = all.filter((u) => u.status !== 'booked' && !(v.sale === 'closed' && unitStatus(u) === 'held'));
  if (!rows.length) throw new Error('These units are sold or on hold, so they cannot be changed');
  const ids = rows.map((u) => u.id);
  if (v.type || v.area !== '' || v.facing) await tx.update(crmUnits).set({ ...(v.type ? { type: v.type } : {}), ...(v.area !== '' ? { area: v.area } : {}), ...(v.facing ? { facing: v.facing } : {}) }).where(inArray(crmUnits.id, ids));
  if (v.sale) {
    const free = rows.filter((u) => unitStatus(u) !== 'held').map((u) => u.id);
    if (free.length) await tx.update(crmUnits).set({ status: v.sale === 'closed' ? 'blocked' : 'available', leadId: null, heldBy: null, holdUntil: null }).where(inArray(crmUnits.id, free));
  }
  if (v.price) {
    const { how, value } = v.price;
    const byPrice = new Map<number | null, string[]>();
    for (const u of rows) {
      const now = { ...u, area: v.area === '' ? u.area : v.area };
      const price = how === 'project' ? null : how === 'fixed' ? Math.round(value) : how === 'rate' ? listPrice({ ...now, price: null }, { ...p, rate: value }) : Math.round(how === 'percent' ? listPrice(now, p) * (1 + value / 100) : listPrice(now, p) + value);
      if (price !== null && (price <= 0 || price > 1e11)) throw new Error(`${u.unitNo} would have no valid price. Check the amount.`);
      byPrice.set(price, [...(byPrice.get(price) ?? []), u.id]);
    }
    const prices = [...byPrice];
    if (prices.length === 1) await tx.update(crmUnits).set({ price: prices[0][0] }).where(inArray(crmUnits.id, prices[0][1]));
    else for (let i = 0; i < prices.length; i += 500) {
      const part = prices.slice(i, i + 500);
      await tx.update(crmUnits).set({ price: sql`case ${sql.join(part.map(([price, list]) => sql`when ${inArray(crmUnits.id, list)} then ${price}::numeric`), sql` `)} end` }).where(inArray(crmUnits.id, part.flatMap(([, list]) => list)));
    }
  }
  return { changed: rows.length, skipped: all.length - rows.length };
}

/** Takes units away that were added by mistake. A unit that was ever sold or asked a discount for stays. */
export async function removeUnits(tx: Tx, ctx: SessionContext, raw: { projectId: string; ids: string[] }) {
  requireRole(await myRole(tx, ctx), 'admin');
  const v = z.object(picked).parse(raw);
  await ownProject(tx, ctx, v.projectId);
  const all = await lockUnits(tx, ctx, v);
  const free = all.filter((u) => !['booked', 'held'].includes(unitStatus(u))).map((u) => u.id);
  const used = free.length ? new Set([
    ...(await tx.select({ id: crmBookings.unitId }).from(crmBookings).where(inArray(crmBookings.unitId, free))),
    ...(await tx.select({ id: crmDiscounts.unitId }).from(crmDiscounts).where(inArray(crmDiscounts.unitId, free))),
  ].map((r) => r.id)) : new Set();
  const go = free.filter((id) => !used.has(id));
  if (!go.length) throw new Error('These units are on hold or have sales history, so they stay. Mark them not for sale instead.');
  await tx.delete(crmUnits).where(inArray(crmUnits.id, go));
  return { removed: go.length, kept: all.length - go.length };
}

export async function updateUnit(tx: Tx, ctx: SessionContext, raw: { id: string; type: string; area: number | string; facing: string; price: number | string | null; blocked: boolean }) {
  requireRole(await myRole(tx, ctx), 'manager');
  const u = await lockUnit(tx, ctx, raw.id);
  if (u.status === 'booked') throw new Error('This unit is booked. Its price is fixed in the booking.');
  const held = unitStatus(u) === 'held';
  if (raw.blocked && held) throw new Error('This unit is on hold. Release it first.');
  await tx.update(crmUnits).set({
    type: z.string().trim().min(1).max(40).parse(raw.type), area: z.coerce.number().positive().max(1e6).parse(raw.area), facing: raw.facing?.trim().slice(0, 30) || null,
    price: raw.price === null || raw.price === '' ? null : z.coerce.number().positive('Enter a price above zero, or leave it empty').max(1e11).parse(raw.price),
    ...(held ? {} : { status: raw.blocked ? ('blocked' as const) : ('available' as const), leadId: null, heldBy: null, holdUntil: null }),
  }).where(eq(crmUnits.id, u.id));
  return { ok: true as const };
}

export async function lockUnit(tx: Tx, ctx: SessionContext, id: string) {
  const [u] = await tx.select().from(crmUnits).where(and(eq(crmUnits.companyId, ctx.companyId), eq(crmUnits.id, z.uuid().parse(id)), inProjects(await myAccess(tx, ctx), crmUnits.projectId))).for('update');
  if (!u) throw new Error('Unit not found');
  return u;
}

/** One project's units. An executive sees that a unit is taken, not by whose buyer. */
export async function board(tx: Tx, ctx: SessionContext, projectId?: string) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager', 'accounts');
  const all = (await projects(tx, ctx)).filter((p) => p.active);
  const project = all.find((p) => p.id === projectId) ?? all[0];
  const cfg = await settings(tx, ctx.companyId);
  const rates = { gstPct: cfg.gstPct, stampPct: cfg.stampPct, regPct: cfg.regPct };
  if (!project) return { me, projects: [], project: null, units: [], rates, discountLimit: cfg.discountLimit, holdHours: cfg.holdHours };
  const rows = await tx.select({ u: crmUnits, lead: crmLeads.name, leadOwner: crmLeads.ownerId }).from(crmUnits).leftJoin(crmLeads, eq(crmLeads.id, crmUnits.leadId)).where(and(eq(crmUnits.companyId, ctx.companyId), eq(crmUnits.projectId, project.id))).orderBy(asc(crmUnits.tower), desc(crmUnits.floor), asc(crmUnits.unitNo));
  const approved = await tx.select({ unitId: crmDiscounts.unitId, leadId: crmDiscounts.leadId, pct: crmDiscounts.pct }).from(crmDiscounts).where(and(eq(crmDiscounts.companyId, ctx.companyId), eq(crmDiscounts.status, 'approved'), eq(crmDiscounts.byId, ctx.membershipId)));
  return {
    me, project, rates, approved, discountLimit: cfg.discountLimit, holdHours: cfg.holdHours,
    projects: all.map((p) => ({ id: p.id, name: p.name })),
    units: rows.map(({ u, lead, leadOwner }) => {
      const status = unitStatus(u);
      const mine = me !== 'exec' || leadOwner === ctx.membershipId;
      const taken = status === 'held' || status === 'booked';
      return { id: u.id, tower: u.tower, floor: u.floor, unitNo: u.unitNo, type: u.type, area: u.area, facing: u.facing, price: u.price, status, list: listPrice(u, project), holdUntil: status === 'held' ? u.holdUntil : null, leadId: taken && mine ? u.leadId : null, buyer: taken ? (mine ? lead : 'Another executive’s buyer') : null };
    }),
  };
}
export type UnitBoard = Awaited<ReturnType<typeof board>>;

export async function hold(tx: Tx, ctx: SessionContext, raw: { unitId: string; leadId: string }) {
  const me = await myRole(tx, ctx);
  const lead = await lockLead(tx, ctx, me, z.uuid('Choose the buyer').parse(raw.leadId));
  if (lead.stage === 'lost') throw new Error('This lead is marked lost. Reopen it first.');
  const u = await lockUnit(tx, ctx, raw.unitId);
  if (unitStatus(u) !== 'available') throw new Error(`${u.unitNo} was just taken. Choose another unit.`);
  const { holdHours } = await settings(tx, ctx.companyId);
  await tx.update(crmUnits).set({ status: 'held', leadId: lead.id, heldBy: ctx.membershipId, holdUntil: new Date(Date.now() + holdHours * 36e5) }).where(eq(crmUnits.id, u.id));
  await touched(tx, lead);
  await log(tx, ctx, lead.id, 'unit', `${u.unitNo} held for ${holdHours} hours`);
  return { ok: true as const };
}

export async function release(tx: Tx, ctx: SessionContext, raw: { unitId: string }) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager');
  const u = await lockUnit(tx, ctx, raw.unitId);
  if (u.status !== 'held') throw new Error('This unit is not on hold');
  if (!isBoss(me) && u.heldBy !== ctx.membershipId) await lockLead(tx, ctx, me, u.leadId ?? '');
  await tx.update(crmUnits).set({ status: 'available', leadId: null, heldBy: null, holdUntil: null }).where(eq(crmUnits.id, u.id));
  if (u.leadId) await log(tx, ctx, u.leadId, 'unit', `Hold on ${u.unitNo} released`);
  return { ok: true as const };
}

const sheetInput = z.object({ unitId: z.uuid(), leadId: z.uuid('Choose the buyer'), parking: z.coerce.number().int().min(0).max(10), discountPct: z.coerce.number().min(0).max(25) });

async function mayOffer(tx: Tx, ctx: SessionContext, me: CrmRole, limit: number, v: z.output<typeof sheetInput>) {
  if (isBoss(me) || v.discountPct <= limit) return true;
  const [ok] = await tx.select({ id: crmDiscounts.id }).from(crmDiscounts).where(and(eq(crmDiscounts.unitId, v.unitId), eq(crmDiscounts.leadId, v.leadId), eq(crmDiscounts.status, 'approved'), sql`${crmDiscounts.pct} >= ${v.discountPct}`)).limit(1);
  return !!ok;
}

/** The cost sheet as a WhatsApp message. The server works the price out again and checks the discount. */
export async function shareSheet(tx: Tx, ctx: SessionContext, raw: z.input<typeof sheetInput>) {
  const me = await myRole(tx, ctx);
  const v = sheetInput.parse(raw);
  const lead = await lockLead(tx, ctx, me, v.leadId);
  const u = await lockUnit(tx, ctx, v.unitId);
  const st = unitStatus(u);
  if (st === 'blocked' || ((st === 'held' || st === 'booked') && u.leadId !== lead.id)) throw new Error(`${u.unitNo} is not available for this buyer`);
  const cfg = await settings(tx, ctx.companyId);
  if (!(await mayOffer(tx, ctx, me, cfg.discountLimit, v))) throw new Error(`You can offer up to ${cfg.discountLimit}%. Ask your manager for more.`);
  const [p] = await tx.select().from(crmProjects).where(eq(crmProjects.id, u.projectId));
  const c = costSheet(u, p, cfg, v);
  const { inr, tax, duty } = await marketOf(tx, ctx.companyId);
  const lines = [
    fillTemplate('Hi {name}, here is the price for ' + `${u.unitNo} (${u.type}, ${u.area} sq ft) at ${p.name}:`, { name: lead.name, project: p.name, owner: ctx.name, company: ctx.companyName }), '',
    `Unit price: ${inr(c.list)}`, ...(c.discount ? [`Discount: -${inr(c.discount)}`] : []), ...(c.parking ? [`Parking: ${inr(c.parking)}`] : []), ...(c.amenities ? [`Amenities: ${inr(c.amenities)}`] : []),
    `Agreement value: ${inr(c.agreement)}`, ...(c.gst ? [`${tax}: ${inr(c.gst)}`] : []), `${duty}${c.registration ? ' and registration' : ''}: ${inr(c.stamp + c.registration)}`, `Total: ${inr(c.total)}`, '', 'Indicative price. Taxes and duties are as applicable on the day.', `${ctx.name}, ${ctx.companyName}`,
  ];
  await log(tx, ctx, lead.id, 'whatsapp', `Cost sheet for ${u.unitNo} opened in WhatsApp: ${inr(c.agreement)}${v.discountPct ? ` with ${v.discountPct}% discount` : ''}`);
  await touched(tx, lead);
  return { url: waLink(lead.phoneNorm, lines.join('\n')) };
}

export async function askDiscount(tx: Tx, ctx: SessionContext, raw: z.input<typeof sheetInput> & { reason?: string }) {
  const me = await myRole(tx, ctx);
  const v = sheetInput.parse(raw);
  const lead = await lockLead(tx, ctx, me, v.leadId);
  const u = await lockUnit(tx, ctx, v.unitId);
  if (v.discountPct <= 0) throw new Error('Choose the discount first');
  const [open] = await tx.select({ id: crmDiscounts.id }).from(crmDiscounts).where(and(eq(crmDiscounts.unitId, u.id), eq(crmDiscounts.leadId, lead.id), eq(crmDiscounts.status, 'pending')));
  if (open) throw new Error('A request for this buyer and unit is already waiting');
  await tx.insert(crmDiscounts).values({ companyId: ctx.companyId, leadId: lead.id, unitId: u.id, pct: v.discountPct, reason: raw.reason?.trim().slice(0, 500) || null, byId: ctx.membershipId });
  await log(tx, ctx, lead.id, 'unit', `Asked for ${v.discountPct}% discount on ${u.unitNo}`);
  return { ok: true as const };
}

export async function decideDiscount(tx: Tx, ctx: SessionContext, raw: { id: string; approve: boolean }) {
  requireRole(await myRole(tx, ctx), 'manager');
  const [ask] = await tx.select({ unitId: crmDiscounts.unitId }).from(crmDiscounts).where(and(eq(crmDiscounts.companyId, ctx.companyId), eq(crmDiscounts.id, z.uuid().parse(raw.id))));
  if (ask) await lockUnit(tx, ctx, ask.unitId); // Only for projects this manager works with.
  const [d] = await tx.update(crmDiscounts).set({ status: raw.approve ? 'approved' : 'rejected', decidedBy: ctx.membershipId, decidedAt: new Date() }).where(and(eq(crmDiscounts.companyId, ctx.companyId), eq(crmDiscounts.id, z.uuid().parse(raw.id)), eq(crmDiscounts.status, 'pending'))).returning();
  if (!d) throw new Error('This request was already decided');
  await log(tx, ctx, d.leadId, 'unit', `${d.pct}% discount ${raw.approve ? 'approved' : 'not approved'}`);
  return { ok: true as const };
}

export async function discountList(tx: Tx, ctx: SessionContext) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager');
  const rows = await tx.select({ d: crmDiscounts, lead: crmLeads.name, unit: crmUnits, project: crmProjects }).from(crmDiscounts).innerJoin(crmLeads, eq(crmLeads.id, crmDiscounts.leadId)).innerJoin(crmUnits, eq(crmUnits.id, crmDiscounts.unitId)).innerJoin(crmProjects, eq(crmProjects.id, crmUnits.projectId))
    .where(and(eq(crmDiscounts.companyId, ctx.companyId), isBoss(me) ? undefined : eq(crmDiscounts.byId, ctx.membershipId), saleAccess(await myAccess(tx, ctx)))).orderBy(sql`${crmDiscounts.status} = 'pending' desc`, desc(crmDiscounts.createdAt)).limit(100);
  const who = await names(tx, rows.flatMap((r) => [r.d.byId, r.d.decidedBy]));
  return { me, rows: rows.map((r) => ({ id: r.d.id, leadId: r.d.leadId, lead: r.lead, unitNo: r.unit.unitNo, project: r.project.name, pct: r.d.pct, value: Math.round((listPrice(r.unit, r.project) * r.d.pct) / 100), reason: r.d.reason, status: r.d.status, by: who.get(r.d.byId) ?? '', decidedBy: r.d.decidedBy ? (who.get(r.d.decidedBy) ?? '') : null, at: r.d.createdAt })) };
}
export const pendingDiscounts = async (tx: Tx, ctx: SessionContext) => (await tx.select({ n: count() }).from(crmDiscounts).innerJoin(crmLeads, eq(crmLeads.id, crmDiscounts.leadId)).innerJoin(crmUnits, eq(crmUnits.id, crmDiscounts.unitId)).where(and(eq(crmDiscounts.companyId, ctx.companyId), eq(crmDiscounts.status, 'pending'), saleAccess(await myAccess(tx, ctx)))))[0].n;

/** Units per project and status, for the project list and the dashboard. */
export async function stock(tx: Tx, ctx: SessionContext) {
  const rows = await tx.select({ projectId: crmUnits.projectId, status: crmUnits.status, holdUntil: crmUnits.holdUntil }).from(crmUnits).where(and(eq(crmUnits.companyId, ctx.companyId), inProjects(await myAccess(tx, ctx), crmUnits.projectId)));
  const out = new Map<string, { total: number; available: number; held: number; booked: number; blocked: number }>();
  for (const r of rows) {
    const s = out.get(r.projectId) ?? { total: 0, available: 0, held: 0, booked: 0, blocked: 0 };
    s.total++;
    s[unitStatus(r)]++;
    out.set(r.projectId, s);
  }
  return out;
}
