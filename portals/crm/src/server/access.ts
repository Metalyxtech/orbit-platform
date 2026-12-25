import { and, asc, eq, inArray, isNull, notInArray, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@orbit/core';
import { crmAccess, crmLeads, crmPortals, crmProjects, crmUnits, type Tx } from '@orbit/db';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { OPEN_STAGES } from '../config';
import { PROPERTY_SITES } from '../packages';

// Who may work with which projects and which property sites. The company admin (or SteelConnect360)
// sets it per person; every list, page, download and change in the CRM asks here. Nothing set means
// everything, and company admins and management always reach everything.

const pgCode = (err: unknown) => (err as { code?: string })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
/** A CRM table is missing: its migration has not run yet. */
export const notReady = (err: unknown) => pgCode(err) === '42P01' || /relation "crm_\w+" does not exist/.test(String(err));

/** null = all. */
export interface AccessChoice { projects: string[] | null; sites: string[] | null }
/** hidden: names of property sites whose leads this person does not see. */
export interface Access { projects: string[] | null; hidden: string[] }
export const EVERYTHING: Access = { projects: null, hidden: [] };
export const seesAll = (companyRole: string) => companyRole === 'company_admin' || companyRole === 'management';

/** Before migration 0056 nobody has a limit. */
async function safe<T>(tx: Tx, fallback: T, fn: (sp: Tx) => Promise<T>) {
  try {
    return await tx.transaction((sp) => fn(sp as unknown as Tx));
  } catch (err) {
    if (notReady(err)) return fallback;
    throw err;
  }
}

/** Every property site there is: the ones we know, and others this company added. */
const siteNames = async (tx: Tx, companyId: string) => [...new Set([...PROPERTY_SITES.map((s) => s.name), ...(await safe(tx, [] as { name: string }[], (sp) => sp.select({ name: crmPortals.name }).from(crmPortals).where(eq(crmPortals.companyId, companyId)))).map((p) => p.name)])];

/** The limits of these people; someone without a limit is not in the map. */
export async function accessOf(tx: Tx, companyId: string, ids: string[]): Promise<Map<string, Access>> {
  const rows = ids.length ? await choices(tx, companyId, ids) : new Map<string, AccessChoice>();
  if (!rows.size) return new Map();
  const names = [...rows.values()].some((r) => r.sites) ? await siteNames(tx, companyId) : [];
  return new Map([...rows].map(([id, r]) => [id, { projects: r.projects, hidden: r.sites ? names.filter((n) => !r.sites!.includes(n)) : [] }]));
}
export async function myAccess(tx: Tx, ctx: SessionContext): Promise<Access> {
  if (seesAll(ctx.role)) return EVERYTHING;
  return (await accessOf(tx, ctx.companyId, [ctx.membershipId])).get(ctx.membershipId) ?? EVERYTHING;
}

/** May this person work with a lead of this project and source? A lead without a project is open to whoever has it. */
export const reaches = (a: Access, projectId: string | null, source: string | null) => (!projectId || !a.projects || a.projects.includes(projectId)) && !(source && a.hidden.includes(source));

export const inProjects = (a: Access, column: AnyPgColumn): SQL | undefined => (a.projects ? inArray(column, a.projects) : undefined);
export const inSites = (a: Access): SQL | undefined => (a.hidden.length ? notInArray(crmLeads.source, a.hidden) : undefined);
export const leadAccess = (a: Access): SQL | undefined => and(a.projects ? or(isNull(crmLeads.projectId), inArray(crmLeads.projectId, a.projects)) : undefined, inSites(a));
/** For rows about a unit and its buyer (bookings, discounts), with crmUnits and crmLeads joined. */
export const saleAccess = (a: Access): SQL | undefined => and(inProjects(a, crmUnits.projectId), inSites(a));

/* ---- Setting it (People and portals, and Super Admin) ---- */

const choices = (tx: Tx, companyId: string, ids: string[]) =>
  safe(tx, new Map<string, AccessChoice>(), async (sp) => new Map((await sp.select().from(crmAccess).where(and(eq(crmAccess.companyId, companyId), inArray(crmAccess.membershipId, ids)))).map((r) => [r.membershipId, { projects: r.projects, sites: r.sites }])));

/** What can be given, and what these people have now. */
export async function page(tx: Tx, companyId: string, ids: string[]) {
  return {
    ready: await safe(tx, false, async (sp) => { await sp.select({ id: crmAccess.membershipId }).from(crmAccess).limit(1); return true; }),
    projects: await safe(tx, [] as { id: string; name: string; location: string }[], (sp) => sp.select({ id: crmProjects.id, name: crmProjects.name, location: crmProjects.location }).from(crmProjects).where(eq(crmProjects.companyId, companyId)).orderBy(asc(crmProjects.name))),
    sites: (await safe(tx, [] as { name: string }[], (sp) => sp.select({ name: crmPortals.name }).from(crmPortals).where(eq(crmPortals.companyId, companyId)).orderBy(asc(crmPortals.name)))).map((s) => s.name),
    people: Object.fromEntries(await choices(tx, companyId, ids)) as Record<string, AccessChoice>,
  };
}

const list = z.array(z.string().min(1).max(200)).max(500).nullable();
/** Saves one person's limits; the caller has checked who is asking and that the person is in the company. Says how many of their open leads they can no longer see. */
export async function save(tx: Tx, companyId: string, membershipId: string, raw: AccessChoice) {
  const v = z.object({ projects: list, sites: list }).parse(raw);
  const known = await page(tx, companyId, [membershipId]);
  if (!known.ready) throw new Error('Project and site access switches on after the latest database update.');
  if (v.projects?.some((id) => !known.projects.some((p) => p.id === id))) throw new Error('One of the projects was deleted. Reload the page.');
  // A site the person already had may have left the list since; it is kept, so its old leads stay with them.
  const had = known.people[membershipId]?.sites ?? [];
  if (v.sites?.some((n) => !known.sites.includes(n) && !had.includes(n))) throw new Error('One of the property sites was removed. Reload the page.');
  const set = { projects: v.projects && [...new Set(v.projects)], sites: v.sites && [...new Set(v.sites)] };
  if (!set.projects && !set.sites) await tx.delete(crmAccess).where(and(eq(crmAccess.companyId, companyId), eq(crmAccess.membershipId, membershipId)));
  else await tx.insert(crmAccess).values({ membershipId, companyId, ...set }).onConflictDoUpdate({ target: crmAccess.membershipId, set: { ...set, updatedAt: new Date() } });
  const a = (await accessOf(tx, companyId, [membershipId])).get(membershipId);
  if (!a) return { outside: 0 };
  const theirs = await tx.select({ projectId: crmLeads.projectId, source: crmLeads.source }).from(crmLeads).where(and(eq(crmLeads.companyId, companyId), eq(crmLeads.ownerId, membershipId), inArray(crmLeads.stage, OPEN_STAGES)));
  return { outside: theirs.filter((l) => !reaches(a, l.projectId, l.source)).length };
}
/** The person left the company. */
export const clear = (tx: Tx, membershipId: string) => safe(tx, undefined, async (sp) => { await sp.delete(crmAccess).where(eq(crmAccess.membershipId, membershipId)); });
