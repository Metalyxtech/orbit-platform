import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { audit, type ActionContext, type SessionContext } from '@orbit/core';
import { isNoLogin } from '@orbit/core/no-login';
import { changeTeams } from '@orbit/core/team-sets';
import { teamsOverview } from '@orbit/core/teams';
import { memberships, users, type Tx } from '@orbit/db';
import { access as crm } from '@orbit/portal-crm/server';
import { admin as tsAdmin } from '@orbit/portal-timesheet/server';
import { assertWithinPlan } from '../billing/state';
import { changePersonPortal, peopleAndPortals, setPersonPortalRole } from './people';

// One person's access on one page: their details, the portals they open and their role in each, and
// the projects and sites they work on. The company admin (People and portals) and SteelConnect360's
// Super Admin use the same functions, so both follow the same rules, plan and change history.

const CRM = 'estatedesk';
const usesAll = (role: string) => role === 'company_admin' || role === 'management';
const requireAdmin = (ctx: SessionContext) => {
  if (ctx.role !== 'company_admin') throw new Error('Only the company admin can manage people');
};

/** What can be given to people: projects and sites of the CRM, and project teams of the other portals. */
export async function accessChoices(tx: Tx, ctx: SessionContext, portals: { id: string }[], ids: string[]) {
  requireAdmin(ctx);
  const teams = portals.some((p) => p.id !== CRM) ? await teamsOverview(tx, ctx) : null;
  return {
    crm: portals.some((p) => p.id === CRM) ? await crm.page(tx, ctx.companyId, ids) : null,
    teams: teams?.ready ? teams.projects.map((p) => ({ key: p.key, number: p.number, title: p.title, customer: p.customer, members: p.members })) : null,
  };
}
export type AccessChoices = Awaited<ReturnType<typeof accessChoices>>;

/** Everyone, and what can be given: the list page with its bar for several people at once. */
export async function peopleWithAccess(tx: Tx, ctx: SessionContext) {
  const data = await peopleAndPortals(tx, ctx);
  return { data, choices: await accessChoices(tx, ctx, data.portals, data.people.map((p) => p.membershipId)) };
}

export async function personAccess(tx: Tx, ctx: SessionContext, membershipId: string) {
  requireAdmin(ctx);
  if (!z.uuid().safeParse(membershipId).success) return null;
  const { data, choices } = await peopleWithAccess(tx, ctx);
  const person = data.people.find((p) => p.membershipId === membershipId);
  if (!person) return null;
  const [m] = await tx.select({ supervisorId: memberships.supervisorId, joinedAt: memberships.createdAt, login: users.workosUserId, platform: users.isSuperAdmin }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.id, membershipId));
  return {
    person, choices, roleNames: data.roleNames, portals: data.portals, locked: data.locked,
    supervisorId: m.supervisorId, joinedAt: m.joinedAt.toISOString(), noLogin: isNoLogin(person.email), canRename: mayRename(ctx, m),
    bosses: data.people.filter((p) => p.membershipId !== membershipId && p.status === 'active' && !isNoLogin(p.email) && p.role !== 'employee').map((p) => ({ id: p.membershipId, name: p.name, role: data.roleNames[p.role] ?? p.role })),
  };
}
export type PersonAccess = NonNullable<Awaited<ReturnType<typeof personAccess>>>;

/** The name belongs to the account, which can be in other companies too: after the first sign-in only its owner and Super Admin change it. */
const mayRename = (ctx: SessionContext, u: { login: string; platform: boolean }) => !u.platform && (ctx.userId === NOBODY || !u.login.startsWith('user_'));
const NOBODY = '00000000-0000-0000-0000-000000000000';

const names = z.array(z.string().min(1).max(200)).max(500);
const saveInput = z.object({
  membershipId: z.uuid(),
  details: z
    .object({
      name: z.string().trim().min(2, 'Enter the full name').max(120),
      title: z.string().trim().max(100),
      role: z.enum(['employee', 'supervisor', 'project_manager', 'management', 'company_admin']),
      supervisorId: z.uuid().nullable(),
      status: z.enum(['pending', 'active', 'disabled']),
    })
    .partial()
    .default({}),
  /** Every portal of the company: on or off, and the role in it. */
  portals: z.record(z.string(), z.object({ on: z.boolean(), role: z.string().max(40).nullable() })).default({}),
  crm: z.object({ projects: names.nullable(), sites: names.nullable() }).optional(),
  teams: z.object({ add: names, remove: names }).optional(),
});
export type SaveAccess = z.input<typeof saveInput>;

/** Saves everything changed on a person's page together: all of it, or nothing. */
export async function savePersonAccess(tx: Tx, ctx: ActionContext, raw: SaveAccess) {
  requireAdmin(ctx);
  const v = saveInput.parse(raw);
  const { name, ...set } = v.details;
  const who = and(eq(memberships.id, v.membershipId), eq(memberships.companyId, ctx.companyId));
  const [m] = await tx.select({ role: memberships.role, status: memberships.status, userId: users.id, name: users.name, email: users.email, login: users.workosUserId, platform: users.isSuperAdmin }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(who);
  if (!m || (m.status as string) === 'removed') throw new Error('This person is no longer in the company');
  if (v.membershipId === ctx.membershipId && ((set.role && set.role !== m.role) || (set.status && set.status !== m.status))) throw new Error('You cannot change your own company role or block yourself. Ask another company admin.');
  if (set.role && usesAll(set.role) && isNoLogin(m.email)) throw new Error(`${m.name} has no login yet, so they cannot be an admin or manager. Give them a login first.`);

  if (name && name !== m.name) {
    if (!mayRename(ctx, m)) throw new Error(`${m.name} signs in with their own account, so only they can change their name.`);
    await tx.update(users).set({ name }).where(eq(users.id, m.userId));
    await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: 'membership.rename', entity: 'memberships', entityId: v.membershipId, data: { summary: [`${m.name} is now ${name}`] }, requestId: ctx.requestId });
  }
  const role = set.role ?? m.role;
  if (set.status === 'active' && m.status !== 'active') await assertWithinPlan(tx, ctx, 'user', undefined, role, { noLogin: isNoLogin(m.email) });
  if (Object.keys(set).length) await tsAdmin.updateMember(tx, ctx, { membershipId: v.membershipId, ...set, ...(set.title === undefined ? {} : { title: set.title || null }) });

  // As they are now: letting someone in switched on what they had asked for.
  const { data } = await peopleWithAccess(tx, ctx);
  const now = data.people.find((p) => p.membershipId === v.membershipId)!;
  for (const [portal, want] of Object.entries(v.portals)) {
    const p = data.portals.find((x) => x.id === portal);
    if (!p) throw new Error('Your company does not have one of these portals any more. Reload the page.');
    if (!usesAll(role)) {
      if (want.on !== (now.access[portal] === 'on')) await changePersonPortal(tx, ctx, { membershipId: v.membershipId, portal, action: want.on ? 'grant' : 'remove' });
    }
    if (p.roles && want.role && (want.on || usesAll(role)) && role !== 'company_admin' && want.role !== now.portalRole[portal]) await giveRole(tx, ctx, { id: v.membershipId, name: now.name }, p, want.role);
  }
  let outside = 0;
  if (!usesAll(role)) {
    if (v.crm) outside = (await giveCrm(tx, ctx, { id: v.membershipId, name: now.name }, v.crm)).outside;
    if (v.teams) await changeTeams(tx, ctx, { memberIds: [v.membershipId], ...v.teams });
  }
  return { outside };
}

type Named = { id: string; name: string };
async function giveRole(tx: Tx, ctx: ActionContext, who: Named, portal: { id: string; name: string; roles: { id: string; label: string }[] | null | undefined }, role: string) {
  await setPersonPortalRole(tx, ctx, { membershipId: who.id, portal: portal.id, role });
  await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: 'member_portal.role', entity: 'memberships', entityId: who.id, data: { summary: [`${who.name}: ${portal.roles?.find((r) => r.id === role)?.label ?? role} in ${portal.name}`] }, requestId: ctx.requestId });
}
async function giveCrm(tx: Tx, ctx: ActionContext, who: Named, choice: { projects: string[] | null; sites: string[] | null }) {
  const res = await crm.save(tx, ctx.companyId, who.id, choice);
  const { projects } = await crm.page(tx, ctx.companyId, []);
  const say = (what: string, list: string[] | null) => `${who.name}: ${list === null ? `all ${what}` : list.length ? `${what}: ${list.slice(0, 20).join(', ')}${list.length > 20 ? ` and ${list.length - 20} more` : ''}` : `no ${what}`}`;
  await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: 'membership.access', entity: 'memberships', entityId: who.id, data: { summary: [say('CRM projects', choice.projects && choice.projects.map((id) => projects.find((p) => p.id === id)?.name ?? id)), say('property sites', choice.sites)] }, requestId: ctx.requestId });
  return res;
}

const manyInput = z.object({
  membershipIds: z.array(z.uuid()).min(1, 'Select at least one person').max(200, 'Change up to 200 people at a time'),
  portal: z.object({ id: z.string().min(1).max(40), on: z.boolean(), role: z.string().max(40).nullish() }).optional(),
  /** undefined: leave as it is. null: all of them. */
  crm: z.object({ projects: names.nullable().optional(), sites: names.nullable().optional() }).optional(),
  teams: z.object({ add: names, remove: names }).optional(),
});
export type SaveMany = z.input<typeof manyInput>;

/** The same change for several people at once. Admins and management are left out: they always have everything. */
export async function saveManyAccess(tx: Tx, ctx: ActionContext, raw: SaveMany) {
  requireAdmin(ctx);
  const v = manyInput.parse(raw);
  const { data, choices } = await peopleWithAccess(tx, ctx);
  const chosen = data.people.filter((p) => v.membershipIds.includes(p.membershipId));
  const people = chosen.filter((p) => !usesAll(p.role) && p.status !== 'disabled');
  if (!people.length) throw new Error('Nothing to change: admins and management always have everything, and blocked people have no access.');
  let outside = 0;
  for (const p of people) {
    const who = { id: p.membershipId, name: p.name };
    if (v.portal) {
      const portal = data.portals.find((x) => x.id === v.portal!.id);
      if (!portal) throw new Error('Your company does not have that portal. Reload the page.');
      if (v.portal.on !== (p.access[portal.id] === 'on') || (v.portal.on && p.status === 'pending')) await changePersonPortal(tx, ctx, { membershipId: who.id, portal: portal.id, action: v.portal.on ? 'grant' : 'remove' });
      if (v.portal.on && portal.roles && v.portal.role && v.portal.role !== p.portalRole[portal.id]) await giveRole(tx, ctx, who, portal, v.portal.role);
    }
    if (v.crm) {
      const has = choices.crm?.people[who.id] ?? { projects: null, sites: null };
      outside += (await giveCrm(tx, ctx, who, { projects: v.crm.projects === undefined ? has.projects : v.crm.projects, sites: v.crm.sites === undefined ? has.sites : v.crm.sites })).outside;
    }
  }
  if (v.teams) await changeTeams(tx, ctx, { memberIds: people.map((p) => p.membershipId), ...v.teams });
  return { changed: people.length, skipped: chosen.length - people.length, outside };
}
