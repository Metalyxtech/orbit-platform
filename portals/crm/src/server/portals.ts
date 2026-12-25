import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@orbit/core';
import { crmLeads, crmPlans, crmPortals, crmProjects, customPlans, type Tx } from '@orbit/db';
import { siteStatus, sourceName, type LeadFields } from '../config';
import { atListPrice, PROPERTY_SITES, sitesText, sizeFromPeople } from '../packages';
import { MARKETS } from '../market';
import { capture, settleOwners } from './leads';
import { isDuplicate, marketOf, myRole, notReady, requireRole, seller, sellers, team } from './shared';

// Property sites (99acres, Magicbricks...). Each one gets its own address with its own key, which the
// client gives to their account manager there; the site then sends every enquiry to it.

export type Portal = typeof crmPortals.$inferSelect;
const MAX_LISTINGS = 200;

/** Before migration 0053 there are simply no property sites. */
async function safe<T>(tx: Tx, fallback: T, fn: (sp: Tx) => Promise<T>) {
  try {
    return await tx.transaction((sp) => fn(sp as unknown as Tx));
  } catch (err) {
    if (notReady(err)) return fallback;
    throw err;
  }
}
const mine = (tx: Tx, companyId: string) => tx.select().from(crmPortals).where(eq(crmPortals.companyId, companyId)).orderBy(asc(crmPortals.createdAt), asc(crmPortals.name));

/** Property sites the plan includes; null = all of them. */
export async function siteLimit(tx: Tx, companyId: string): Promise<number | null> {
  const [p] = await tx.select().from(crmPlans).where(eq(crmPlans.companyId, companyId));
  if (p) return p.next && new Date(p.next.from).getTime() <= Date.now() ? p.next.sites : p.sites;
  // Registered before plans had a size: by people, unless SteelConnect360 agreed a price by hand.
  const [deal] = await tx.select().from(customPlans).where(eq(customPlans.companyId, companyId));
  const size = deal?.maxUsers ? sizeFromPeople(deal.maxUsers) : null;
  return size && atListPrice(deal, size, (await marketOf(tx, companyId)).id) ? size.sites : null;
}

export async function page(tx: Tx, ctx: SessionContext) {
  requireRole(await myRole(tx, ctx), 'admin');
  return safe(tx, null, async (sp) => ({
    limit: await siteLimit(sp, ctx.companyId),
    rows: await mine(sp, ctx.companyId),
    people: sellers(await team(sp, ctx)).map((p) => ({ id: p.id, name: p.name })),
    projects: await sp.select({ id: crmProjects.id, name: crmProjects.name }).from(crmProjects).where(and(eq(crmProjects.companyId, ctx.companyId), eq(crmProjects.active, true))).orderBy(asc(crmProjects.name)),
  }));
}
export type PortalsPage = NonNullable<Awaited<ReturnType<typeof page>>>;

export async function add(tx: Tx, ctx: SessionContext, raw: { site: string; name?: string }) {
  requireRole(await myRole(tx, ctx), 'admin');
  const known = PROPERTY_SITES.find((s) => s.id === raw.site);
  const name = known?.name ?? sourceName(z.string().trim().min(2, 'Enter the name of the site').max(40).parse(raw.name ?? ''));
  // One at a time, so two clicks cannot go past the plan.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`crm_portals:${ctx.companyId}`}))`);
  const limit = await siteLimit(tx, ctx.companyId);
  const have = (await mine(tx, ctx.companyId)).length;
  if (limit !== null && have >= limit) throw new Error(`Your plan includes ${sitesText(limit)}. Add more under Plan and billing.`);
  try {
    const [row] = await tx.transaction((sp) => sp.insert(crmPortals).values({ companyId: ctx.companyId, site: known?.id ?? 'other', name }).returning({ id: crmPortals.id }));
    return row;
  } catch (err) {
    if (isDuplicate(err)) throw new Error(`${name} is already in your list`);
    throw err;
  }
}

/** One of the company's sites, locked, for its admin. */
async function own(tx: Tx, ctx: SessionContext, id: string) {
  requireRole(await myRole(tx, ctx), 'admin');
  const [p] = await tx.select().from(crmPortals).where(and(eq(crmPortals.companyId, ctx.companyId), eq(crmPortals.id, z.uuid().parse(id)))).for('update');
  if (!p) throw new Error('That site is no longer in your list');
  return p;
}
const set = (tx: Tx, p: Portal, values: Partial<typeof crmPortals.$inferInsert>) => tx.update(crmPortals).set(values).where(eq(crmPortals.id, p.id));

export async function remove(tx: Tx, ctx: SessionContext, raw: { id: string }) {
  const p = await own(tx, ctx, raw.id);
  await tx.delete(crmPortals).where(eq(crmPortals.id, p.id));
  return { ok: true as const };
}
/** The admin has sent the address to the site: the wait begins. */
export async function asked(tx: Tx, ctx: SessionContext, raw: { id: string }) {
  const p = await own(tx, ctx, raw.id);
  await set(tx, p, { askedAt: new Date(), ...(p.state === 'chosen' ? { state: 'waiting' as const } : {}) });
  return { ok: true as const };
}
/** The old address stops at once; the site needs the new one. */
export async function newKey(tx: Tx, ctx: SessionContext, raw: { id: string }) {
  const p = await own(tx, ctx, raw.id);
  await tx.update(crmPortals).set({ secret: sql`replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')`, state: 'chosen', askedAt: null, testedAt: null, problem: null, problemAt: null }).where(eq(crmPortals.id, p.id));
  return { ok: true as const };
}
export async function setOwner(tx: Tx, ctx: SessionContext, raw: { id: string; ownerId: string }) {
  const p = await own(tx, ctx, raw.id);
  const ownerId = raw.ownerId || null;
  if (ownerId) await seller(tx, ctx, ownerId, null, p.name);
  await set(tx, p, { ownerId });
  return { ok: true as const };
}
/** Says which project a site's listing is, and fills it in on leads that already came from it. */
export async function match(tx: Tx, ctx: SessionContext, raw: { id: string; listing: string; projectId: string }) {
  const p = await own(tx, ctx, raw.id);
  const listing = z.string().min(1).max(200).parse(raw.listing);
  if (!Object.hasOwn(p.listings, listing)) throw new Error('That listing has not sent a lead yet');
  const projectId = raw.projectId || null;
  if (projectId && !(await tx.select({ id: crmProjects.id }).from(crmProjects).where(and(eq(crmProjects.companyId, ctx.companyId), eq(crmProjects.id, z.uuid().parse(projectId))))).length) throw new Error('Project not found');
  await set(tx, p, { listings: { ...p.listings, [listing]: projectId } });
  if (!projectId) return { filled: 0 };
  const rows = await tx.update(crmLeads).set({ projectId }).where(and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.source, p.name), isNull(crmLeads.projectId), sql`position(${`Asked about: ${listing}`} in coalesce(${crmLeads.requirement}, '')) > 0`)).returning({ id: crmLeads.id });
  await settleOwners(tx, ctx, rows.map((r) => r.id));
  return { filled: rows.length };
}

/* ---- Deliveries (called from capture, after the key was checked) ---- */

/** The site this key belongs to. Locked, so its counters stay right when leads arrive together. */
export const siteByKey = (tx: Tx, companyId: string, key: string) =>
  safe(tx, null as Portal | null, async (sp) => (await sp.select().from(crmPortals).where(and(eq(crmPortals.companyId, companyId), eq(crmPortals.secret, key))).for('update'))[0] ?? null);

/** Field names only: a buyer's details are never kept here. */
const noPhone = (raw: Record<string, unknown>) => {
  const names = Object.keys(raw).filter((k) => /^[\w .-]{1,40}$/.test(k)).slice(0, 15);
  return `A lead arrived without a phone number we could read. Ask the site to send it as “phone”.${names.length ? ` They sent: ${names.join(', ')}.` : ''}`;
};
export async function siteTested(tx: Tx, p: Portal, hasPhone: boolean, raw: Record<string, unknown>) {
  await set(tx, p, hasPhone ? { testedAt: new Date(), problem: null, problemAt: null } : { problem: noPhone(raw), problemAt: new Date() });
}
export async function siteLead(tx: Tx, ctx: SessionContext, p: Portal, f: LeadFields, raw: Record<string, unknown>) {
  if (!MARKETS.india.phone(f.phone)) {
    await set(tx, p, { problem: noPhone(raw), problemAt: new Date() });
    return null;
  }
  const listing = f.project.slice(0, 200);
  const owner = p.ownerId && sellers(await team(tx, ctx)).some((x) => x.id === p.ownerId) ? p.ownerId : null; // capture skips someone without access to the project
  const got = await capture(tx, ctx, { ...f, project: listing, source: p.name, projectId: (listing && Object.hasOwn(p.listings, listing) && p.listings[listing]) || null, ownerId: owner });
  if (listing && !Object.hasOwn(p.listings, listing) && Object.keys(p.listings).length < MAX_LISTINGS) {
    // A name we already know as a project matches by itself; anything else waits for the admin.
    const [same] = await tx.select({ id: crmProjects.id }).from(crmProjects).where(and(eq(crmProjects.companyId, ctx.companyId), sql`lower(${crmProjects.name}) = lower(${listing})`));
    p.listings = { ...p.listings, [listing]: same?.id ?? null };
  }
  p.state = 'connected';
  p.leads += 1;
  await set(tx, p, { state: 'connected', connectedAt: p.connectedAt ?? new Date(), lastAt: new Date(), leads: p.leads, listings: p.listings, problem: null, problemAt: null });
  return got;
}

/* ---- For the dashboard and the activity list ---- */

export const portalsNeedingWork = (tx: Tx, ctx: SessionContext) =>
  safe(tx, [] as { id: string; name: string; why: string }[], async (sp) => (await mine(sp, ctx.companyId)).flatMap((p) => { const why = siteStatus(p).attention; return why ? [{ id: p.id, name: p.name, why }] : []; }));
/** Sites picked but not started yet; null when the company picked none. */
export const portalsToStart = (tx: Tx, ctx: SessionContext) =>
  safe(tx, null as number | null, async (sp) => { const rows = await mine(sp, ctx.companyId); return rows.length ? rows.filter((p) => p.state === 'chosen').length : null; });
