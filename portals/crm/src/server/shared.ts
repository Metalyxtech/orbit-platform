import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { portalRoleFor, readMemberPortals, readPortalRoles, type SessionContext } from '@orbit/core';
import { companyBilling, crmActivities, crmLeads, crmSettings, memberships, users, type Tx } from '@orbit/db';
import { marketFor } from '../market';
import { isBoss, type CrmRole } from '../config';
import { crmManifest } from '../manifest';
import { accessOf, EVERYTHING, leadAccess, myAccess, notReady, reaches, seesAll, type Access } from './access';

export const PORTAL = crmManifest.id;
export const SYSTEM = '00000000-0000-0000-0000-000000000000';

const pgCode = (err: unknown) => (err as { code?: string })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
export { notReady };
export const isDuplicate = (err: unknown) => pgCode(err) === '23505';
export const NOT_READY = 'The CRM switches on after the latest database update.';

export async function myRole(tx: Tx, ctx: SessionContext): Promise<CrmRole> {
  if (ctx.membershipId === SYSTEM) return 'admin';
  const stored = (await readPortalRoles(tx, PORTAL, [ctx.membershipId])).get(ctx.membershipId);
  return portalRoleFor(crmManifest, ctx.role, stored) as CrmRole;
}
export function requireRole(me: CrmRole, ...roles: CrmRole[]) {
  if (me !== 'admin' && !roles.includes(me)) throw new Error('Your CRM role cannot do this. Ask your CRM admin.');
}
/** The member writing this, or null for a lead that came in by itself. */
export const actor = (ctx: SessionContext) => (ctx.membershipId === SYSTEM ? null : ctx.membershipId);

export const today = (ctx: Pick<SessionContext, 'timezone'>, at = new Date()) => at.toLocaleDateString('en-CA', { timeZone: ctx.timezone });
/** The moment a local date and time ("2026-12-24", "11:00") happens in the company's time zone. */
export function zoned(day: string, time: string, timeZone: string) {
  const guess = new Date(`${day}T${time}:00Z`);
  const shown = (d: Date) => new Date(`${d.toLocaleString('sv-SE', { timeZone }).replace(' ', 'T')}Z`).getTime();
  const first = new Date(guess.getTime() - (shown(guess) - guess.getTime()));
  // Again from the answer, so the hour after a clock change is right too.
  return new Date(guess.getTime() - (shown(first) - first.getTime()));
}

/** How this company writes money, taxes and phone numbers. */
export async function marketOf(tx: Tx, companyId: string) {
  const [b] = await tx.select({ currency: companyBilling.currency }).from(companyBilling).where(eq(companyBilling.companyId, companyId));
  return marketFor(b?.currency);
}
export async function settings(tx: Tx, companyId: string) {
  const read = () => tx.select().from(crmSettings).where(eq(crmSettings.companyId, companyId));
  const [row] = await read();
  if (row) return row;
  await tx.insert(crmSettings).values({ companyId, ...(await marketOf(tx, companyId)).rates }).onConflictDoNothing();
  return (await read())[0];
}
/** Next running number (the row lock keeps two people from getting the same one). */
export async function nextNumber(tx: Tx, ctx: SessionContext, kind: 'booking' | 'invoice') {
  await settings(tx, ctx.companyId);
  const col = kind === 'booking' ? crmSettings.bookingNo : crmSettings.invoiceNo;
  const [r] = await tx.update(crmSettings).set(kind === 'booking' ? { bookingNo: sql`${col} + 1` } : { invoiceNo: sql`${col} + 1` }).where(eq(crmSettings.companyId, ctx.companyId)).returning({ n: col });
  const [y, m] = today(ctx).split('-').map(Number);
  const prefix = kind === 'booking' ? 'BKG' : 'INV';
  // India counts by financial year, April to March; the UAE by calendar year.
  if ((await marketOf(tx, ctx.companyId)).id === 'uae') return `${prefix}-${y}-${String(r.n).padStart(4, '0')}`;
  const fy = m >= 4 ? y : y - 1;
  return `${prefix}-${String(fy).slice(2)}${String(fy + 1).slice(2)}-${String(r.n).padStart(4, '0')}`;
}

export interface Person { id: string; name: string; role: CrmRole; access: Access }
/** Everyone who can open the CRM, with their CRM role. */
export async function team(tx: Tx, ctx: SessionContext): Promise<Person[]> {
  const rows = await tx
    .select({ id: memberships.id, name: users.name, role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.status, 'active')))
    .orderBy(users.name);
  const ids = rows.map((r) => r.id);
  const open = new Set((await readMemberPortals(tx, ids)).filter((r) => r.portal === PORTAL && r.status === 'active').map((r) => r.membershipId));
  const roles = await readPortalRoles(tx, PORTAL, ids);
  const limits = await accessOf(tx, ctx.companyId, ids);
  return rows
    .filter((r) => r.role === 'company_admin' || r.role === 'management' || open.has(r.id))
    .map((r) => ({ id: r.id, name: r.name, role: portalRoleFor(crmManifest, r.role, roles.get(r.id)) as CrmRole, access: (!seesAll(r.role) && limits.get(r.id)) || EVERYTHING }));
}
export const sellers = (people: Person[]) => people.filter((p) => p.role === 'exec' || isBoss(p.role));

/** One salesperson, who must be able to open a lead of this project and source. */
export async function seller(tx: Tx, ctx: SessionContext, id: string, projectId: string | null = null, source: string | null = null) {
  const p = sellers(await team(tx, ctx)).find((x) => x.id === id);
  if (!p) throw new Error('Choose someone from the sales team');
  if (!reaches(p.access, projectId, source)) throw new Error(noReach(p.name));
  return p;
}
export const noReach = (name: string) => `${name} has no access to this project or property site. Choose someone else, or change their access in People and portals.`;

/** Sales executives reach only their own leads; managers and admins all of them. Both only in the projects and property sites given to them. */
export const leadScope = async (tx: Tx, ctx: SessionContext, me: CrmRole): Promise<SQL | undefined> => and(isBoss(me) ? undefined : eq(crmLeads.ownerId, ctx.membershipId), leadAccess(await myAccess(tx, ctx)));

/** One lead this person may work on, locked for changes. */
export async function lockLead(tx: Tx, ctx: SessionContext, me: CrmRole, id: string) {
  requireRole(me, 'exec', 'manager');
  const [lead] = await tx.select().from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.id, id), await leadScope(tx, ctx, me))).for('update');
  if (!lead) throw new Error('This lead is not in your list');
  return lead;
}
export async function log(tx: Tx, ctx: SessionContext, leadId: string, kind: string, text: string) {
  await tx.insert(crmActivities).values({ companyId: ctx.companyId, leadId, kind, text, byId: actor(ctx) });
}
/** First call, message or note: the lead has been answered, and New becomes Contacted. */
export async function touched(tx: Tx, lead: { id: string; stage: string; firstContactAt: Date | null }) {
  await tx
    .update(crmLeads)
    .set({ updatedAt: new Date(), ...(lead.firstContactAt ? {} : { firstContactAt: new Date() }), ...(lead.stage === 'new' ? { stage: 'contacted' as const } : {}) })
    .where(eq(crmLeads.id, lead.id));
}
export async function names(tx: Tx, ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map<string, string>();
  const rows = await tx.select({ id: memberships.id, name: users.name }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(inArray(memberships.id, list));
  return new Map(rows.map((r) => [r.id, r.name]));
}
