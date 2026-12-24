import { and, asc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@orbit/core';
import { crmBookings, crmLeads, crmProjects, crmRules, crmSettings, crmSites, crmTargets, crmTasks, crmUnits, type Tx } from '@orbit/db';
import { DEFAULT_PLAN, isBoss } from '../config';
import { marketOf, myRole, requireRole, sellers, settings, team, today, zoned } from './shared';
import { visitsDone } from './tasks';
import { page as portalsPage } from './portals';
import { creditUse } from './credits';
import { templates, verifyToken } from './whatsapp';

const pct = z.coerce.number().min(0).max(30);
const input = z.object({
  discountLimit: z.coerce.number().min(0).max(25), holdHours: z.coerce.number().int().min(1).max(720), gstPct: pct, stampPct: pct, regPct: pct,
  workStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose the start time'), graceMinutes: z.coerce.number().int().min(0).max(240), selfieRequired: z.boolean(), autoAssign: z.boolean(),
  legalName: z.string().trim().max(200), gstin: z.string().trim().toUpperCase().max(20), address: z.string().trim().max(500),
});
const someInput = input.partial();
/** Saves the settings given; the others stay as they are. */
export async function saveSettings(tx: Tx, ctx: SessionContext, raw: z.input<typeof someInput>) {
  requireRole(await myRole(tx, ctx), 'admin');
  await settings(tx, ctx.companyId);
  const v = someInput.parse(raw);
  const M = await marketOf(tx, ctx.companyId);
  if (v.gstin !== undefined && !M.taxIdRule.test(v.gstin)) throw new Error(`Check the ${M.taxId}: 15 ${M.id === 'uae' ? 'numbers' : 'letters and numbers'}`);
  await tx.update(crmSettings).set({ ...v, updatedAt: new Date() }).where(eq(crmSettings.companyId, ctx.companyId));
  return { ok: true as const };
}

const siteInput = z.object({ name: z.string().trim().min(2, 'Name the place').max(80), lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180), radiusM: z.coerce.number().int().min(30).max(5000) });
export async function addSite(tx: Tx, ctx: SessionContext, raw: z.input<typeof siteInput>) {
  requireRole(await myRole(tx, ctx), 'admin');
  await tx.insert(crmSites).values({ ...siteInput.parse(raw), companyId: ctx.companyId });
  return { ok: true as const };
}
export async function removeSite(tx: Tx, ctx: SessionContext, raw: { id: string }) {
  requireRole(await myRole(tx, ctx), 'admin');
  await tx.delete(crmSites).where(and(eq(crmSites.companyId, ctx.companyId), eq(crmSites.id, z.uuid().parse(raw.id))));
  return { ok: true as const };
}

const opt = z.string().nullish().transform((v) => v || null);
export async function addRule(tx: Tx, ctx: SessionContext, raw: { source?: string | null; projectId?: string | null; ownerId: string }) {
  requireRole(await myRole(tx, ctx), 'admin');
  const v = z.object({ source: opt, projectId: opt, ownerId: z.uuid('Choose who gets the leads') }).parse(raw);
  if (!v.source && !v.projectId) throw new Error('Choose a source or a project');
  if (!sellers(await team(tx, ctx)).some((p) => p.id === v.ownerId)) throw new Error('Choose someone from the sales team');
  if (v.projectId && !(await tx.select({ id: crmProjects.id }).from(crmProjects).where(and(eq(crmProjects.companyId, ctx.companyId), eq(crmProjects.id, v.projectId)))).length) throw new Error('Project not found');
  await tx.insert(crmRules).values({ ...v, companyId: ctx.companyId });
  return { ok: true as const };
}
export async function removeRule(tx: Tx, ctx: SessionContext, raw: { id: string }) {
  requireRole(await myRole(tx, ctx), 'admin');
  await tx.delete(crmRules).where(and(eq(crmRules.companyId, ctx.companyId), eq(crmRules.id, z.uuid().parse(raw.id))));
  return { ok: true as const };
}
/** A new secret in the lead address: every place that uses the old one stops working until it is changed. */
export async function rotateSecret(tx: Tx, ctx: SessionContext) {
  requireRole(await myRole(tx, ctx), 'admin');
  await tx.update(crmSettings).set({ leadSecret: sql`replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')` }).where(eq(crmSettings.companyId, ctx.companyId));
  return { ok: true as const };
}

export async function settingsPage(tx: Tx, ctx: SessionContext) {
  requireRole(await myRole(tx, ctx), 'admin');
  // Tokens never leave the server.
  const { waToken: _t, waAppSecret: _a, leadSecret: _l, ...cfg } = await settings(tx, ctx.companyId);
  const people = sellers(await team(tx, ctx));
  const projects = await tx.select({ id: crmProjects.id, name: crmProjects.name, isSample: crmProjects.isSample }).from(crmProjects).where(eq(crmProjects.companyId, ctx.companyId)).orderBy(asc(crmProjects.name));
  return {
    cfg, people, projects, sites: await tx.select().from(crmSites).where(eq(crmSites.companyId, ctx.companyId)),
    rules: (await tx.select().from(crmRules).where(eq(crmRules.companyId, ctx.companyId)).orderBy(asc(crmRules.createdAt))).map((r) => ({ id: r.id, source: r.source, project: projects.find((p) => p.id === r.projectId)?.name ?? null, owner: people.find((p) => p.id === r.ownerId)?.name ?? 'No longer in the sales team' })),
  };
}
export async function connectPage(tx: Tx, ctx: SessionContext) {
  requireRole(await myRole(tx, ctx), 'admin');
  const cfg = await settings(tx, ctx.companyId);
  const seen = await tx.select({ source: crmLeads.source, n: sql<number>`count(*)::int`, last: sql<string>`max(${crmLeads.createdAt})` }).from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.isSample, false))).groupBy(crmLeads.source);
  return { companyId: ctx.companyId, company: ctx.companyName, portals: await portalsPage(tx, ctx), leadSecret: cfg.leadSecret, verifyToken: verifyToken(cfg.leadSecret), waConnected: !!cfg.waPhoneId, waPhoneId: cfg.waPhoneId, credits: await creditUse(tx, ctx.companyId), seen, templates: await templates(tx, ctx) };
}
export type ConnectPage = Awaited<ReturnType<typeof connectPage>>;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export async function targets(tx: Tx, ctx: SessionContext, wanted?: string) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager');
  const month = wanted && MONTH.test(wanted) ? wanted : today(ctx).slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const [from, to] = [zoned(`${month}-01`, '00:00', ctx.timezone), zoned(`${next}-01`, '00:00', ctx.timezone)];
  const set = await tx.select().from(crmTargets).where(and(eq(crmTargets.companyId, ctx.companyId), eq(crmTargets.month, `${month}-01`)));
  const sold = await tx.select({ id: crmBookings.ownerId, n: sql<number>`count(*)::int`, value: sql<number>`sum(${crmBookings.agreementValue})::float8` }).from(crmBookings).where(and(eq(crmBookings.companyId, ctx.companyId), eq(crmBookings.status, 'active'), gte(crmBookings.bookedAt, from), lt(crmBookings.bookedAt, to))).groupBy(crmBookings.ownerId);
  const visits = await visitsDone(tx, ctx, from, to);
  const people = sellers(await team(tx, ctx)).filter((p) => isBoss(me) || p.id === ctx.membershipId);
  return { month, canSet: isBoss(me), rows: people.map((p) => {
    const t = set.find((x) => x.membershipId === p.id);
    const s = sold.find((x) => x.id === p.id);
    return { id: p.id, name: p.name, bookings: t?.bookings ?? 0, visits: t?.visits ?? 0, sold: s?.n ?? 0, value: s?.value ?? 0, visited: visits.get(p.id) ?? 0 };
  }) };
}
export async function saveTarget(tx: Tx, ctx: SessionContext, raw: { id: string; month: string; bookings: number; visits: number }) {
  requireRole(await myRole(tx, ctx), 'manager');
  const n = z.coerce.number().int().min(0).max(10000);
  const v = z.object({ id: z.uuid(), month: z.string().regex(MONTH), bookings: n, visits: n }).parse(raw);
  if (!sellers(await team(tx, ctx)).some((p) => p.id === v.id)) throw new Error('Choose someone from the sales team');
  await tx.insert(crmTargets).values({ companyId: ctx.companyId, membershipId: v.id, month: `${v.month}-01`, bookings: v.bookings, visits: v.visits }).onConflictDoUpdate({ target: [crmTargets.membershipId, crmTargets.month], set: { bookings: v.bookings, visits: v.visits } });
  return { ok: true as const };
}

/** The example project in each country's own places and prices. */
const EXAMPLE = {
  india: { name: 'Lakeview Heights (sample)', location: 'Kakkanad, Kochi', rate: 6400, floorRise: 40, parkingPrice: 350000, amenitiesPrice: 225000, types: ['2BHK', '3BHK'], times: 1, text: (s: string) => s, source: (s: string) => s },
  uae: { name: 'Marina Heights (sample)', location: 'Dubai Marina, Dubai', rate: 1900, floorRise: 12, parkingPrice: 90000, amenitiesPrice: 0, types: ['2BR', '3BR'], times: 0.28, text: (s: string) => s.replace(/(\d)BHK/g, '$1BR'), source: (s: string) => ({ '99acres': 'Bayut', Magicbricks: 'Property Finder', 'Housing.com': 'Dubizzle' })[s] ?? s },
};
const SAMPLE = [
  ['Asha Menon', '99acres', '2BHK, east facing', 78, 'negotiation', 'hot', 12], ['Rahul Varma', 'Facebook', '3BHK for parents', 110, 'visit', 'hot', 9], ['Fathima Noor', 'Website', '2BHK, ready in a year', 72, 'contacted', 'warm', 7],
  ['Joseph Kurian', 'Walk-in', '3BHK, high floor', 125, 'negotiation', 'hot', 20], ['Divya Nair', 'Magicbricks', '1BHK to rent out', 45, 'contacted', 'cold', 5], ['Sandeep Rao', 'Google Ads', '2BHK near metro', 80, 'new', 'warm', 1],
  ['Meera Pillai', 'Referral', '3BHK with parking', 118, 'visit', 'warm', 15], ['Imran Ali', 'Housing.com', '2BHK', 70, 'new', 'warm', 0], ['Lakshmi Iyer', '99acres', '2BHK for investment', 75, 'lost', 'cold', 25], ['Thomas Mathew', 'WhatsApp', '3BHK', 105, 'new', 'hot', 0],
] as const;
/** An example project with units and buyers, to try the CRM before the real data is in. */
export async function loadSample(tx: Tx, ctx: SessionContext) {
  requireRole(await myRole(tx, ctx), 'admin');
  if ((await tx.select({ id: crmProjects.id }).from(crmProjects).where(eq(crmProjects.companyId, ctx.companyId)).limit(1)).length) throw new Error('Sample data can only be added before your first project');
  const M = await marketOf(tx, ctx.companyId);
  const x = EXAMPLE[M.id];
  const [p] = await tx.insert(crmProjects).values({ companyId: ctx.companyId, name: x.name, location: x.location, possession: 'Dec 2028', rate: x.rate, floorRise: x.floorRise, parkingPrice: x.parkingPrice, amenitiesPrice: x.amenitiesPrice, plan: DEFAULT_PLAN, isSample: true }).returning();
  const stack = [[x.types[0], 1180, 'East'], [x.types[0], 1210, 'West'], [x.types[1], 1640, 'East'], [x.types[1], 1690, 'North']] as const;
  await tx.insert(crmUnits).values(['A', 'B'].flatMap((tower) => Array.from({ length: 8 }, (_, f) => stack.map(([type, area, facing], i) => ({ companyId: ctx.companyId, projectId: p.id, tower, floor: f + 1, unitNo: `${tower}-${String(f + 1).padStart(2, '0')}${String(i + 1).padStart(2, '0')}`, type, area, facing }))).flat()));
  const people = sellers(await team(tx, ctx));
  const execs = people.filter((x) => x.role === 'exec');
  const turn = execs.length ? execs : people;
  // Numbers in a range that is not given out in India, so nobody real is ever messaged by mistake.
  const leads = await tx.insert(crmLeads).values(SAMPLE.map(([name, source, requirement, budgetLakh, stage, interest, ago], i) => {
    const phone = `00000 000${String(i + 10)}`;
    const createdAt = new Date(Date.now() - ago * 864e5 - 36e5);
    return { companyId: ctx.companyId, name, phone, phoneNorm: M.phone(phone)!, source: x.source(source), requirement: x.text(requirement), budgetLakh: Math.round(budgetLakh * x.times * 10) / 10, stage, interest, projectId: p.id, ownerId: turn[i % turn.length]?.id ?? null, createdAt, firstContactAt: stage === 'new' ? null : createdAt, lostReason: stage === 'lost' ? 'Price too high' : null, isSample: true };
  })).onConflictDoNothing().returning();
  const day = (n: number, h: string) => zoned(today(ctx, new Date(Date.now() + n * 864e5)), h, ctx.timezone);
  await tx.insert(crmTasks).values(leads.filter((l) => l.ownerId && ['visit', 'contacted', 'negotiation'].includes(l.stage)).map((l, i) => ({ companyId: ctx.companyId, leadId: l.id, ownerId: l.ownerId!, kind: l.stage === 'visit' ? ('visit' as const) : ('call' as const), title: `${l.stage === 'visit' ? 'Site visit' : 'Call'}: ${l.name}`, dueAt: day(i % 3, `${10 + i}:00`) })));
  return { ok: true as const };
}
export async function removeSample(tx: Tx, ctx: SessionContext) {
  requireRole(await myRole(tx, ctx), 'admin');
  const projects = (await tx.select({ id: crmProjects.id }).from(crmProjects).where(and(eq(crmProjects.companyId, ctx.companyId), eq(crmProjects.isSample, true)))).map((p) => p.id);
  if (!projects.length) throw new Error('There is no sample data');
  const units = (await tx.select({ id: crmUnits.id }).from(crmUnits).where(inArray(crmUnits.projectId, projects))).map((u) => u.id);
  const leads = (await tx.select({ id: crmLeads.id }).from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.isSample, true)))).map((l) => l.id);
  const hit = [units.length ? inArray(crmBookings.unitId, units) : undefined, leads.length ? inArray(crmBookings.leadId, leads) : undefined].filter((x) => x !== undefined);
  const gone = hit.length ? await tx.delete(crmBookings).where(and(eq(crmBookings.companyId, ctx.companyId), or(...hit))).returning({ leadId: crmBookings.leadId, unitId: crmBookings.unitId }) : [];
  if (gone.length) {
    // A real buyer booked on a sample unit goes back to Negotiation; a real unit booked by a sample buyer is free again.
    await tx.update(crmLeads).set({ stage: 'negotiation' }).where(and(inArray(crmLeads.id, gone.map((g) => g.leadId)), eq(crmLeads.stage, 'booked')));
    await tx.update(crmUnits).set({ status: 'available', leadId: null, holdUntil: null, heldBy: null }).where(inArray(crmUnits.id, gone.map((g) => g.unitId)));
  }
  if (leads.length) {
    await tx.update(crmUnits).set({ status: 'available', leadId: null, holdUntil: null, heldBy: null }).where(and(inArray(crmUnits.leadId, leads), eq(crmUnits.status, 'held')));
    await tx.delete(crmLeads).where(inArray(crmLeads.id, leads));
  }
  await tx.delete(crmProjects).where(inArray(crmProjects.id, projects));
  return { ok: true as const };
}
