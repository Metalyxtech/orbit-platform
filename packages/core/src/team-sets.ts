import { and, eq, sql } from 'drizzle-orm';
import { memberships, projectTeams, teamSets, users, type Tx } from '@orbit/db';
import { audit } from './audit';
import { isNoLogin } from './no-login';
import type { ActionContext, SessionContext } from './session';
import { canManageTeams, saveTeam, teamsOverview, type ProjectKind } from './teams';

// Team sets (Home > Project teams). A team set is a saved group of people who work together:
// "Team A, fabrication" = a supervisor and their crew, the engineer and the manager above them.
// The app suggests sets from who reports to whom (Approval workflows box 1 sets everyone's boss),
// the GM or an admin saves them, and a project takes a set in one click. A set's trade is the
// production form its work orders start on (steel fabrication, rebar…). Changing a saved set
// updates every project that uses it. Before migration 0047 runs, sets are simply not offered.

export interface TeamSet {
  id: string;
  name: string;
  trade: string | null;
  memberIds: string[];
}
export interface TeamSuggestion {
  name: string;
  trade: string | null;
  memberIds: string[];
  /** Why these people: "Joseph Thomas and the 6 people who report to them, with Rahul Menon above". */
  why: string;
}

const TRADE = /^[a-z0-9_-]{1,40}$/;
/** GM and company admins see every project anyway: never put on a team. */
const OVERSEER = new Set(['management', 'company_admin']);

const missing = (err: unknown) => {
  const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
  return code === '42P01' || code === '42703' || /team_sets|team_set_id/.test(String(err));
};

/** Runs a read that needs migration 0047 in a savepoint; `fallback` when it has not run. */
async function safe<T>(tx: Tx, fn: (sp: Tx) => Promise<T>, fallback: T): Promise<T> {
  try {
    return await tx.transaction((sp) => fn(sp as Tx));
  } catch (err) {
    if (missing(err)) return fallback;
    throw err;
  }
}

export async function listTeamSets(tx: Tx, companyId: string): Promise<TeamSet[] | null> {
  return safe(
    tx,
    async (sp) => (await sp.select().from(teamSets).where(eq(teamSets.companyId, companyId)).orderBy(teamSets.name)).map((s) => ({ id: s.id, name: s.name, trade: s.trade, memberIds: s.memberIds })),
    null,
  );
}

/** Each project's set and trade (project key = sales order id or company project id). */
export async function projectTeamLinks(tx: Tx, companyId: string): Promise<Map<string, { setId: string | null; trade: string | null }>> {
  const rows = await safe(
    tx,
    (sp) =>
      sp
        .select({ order: projectTeams.salesOrderId, project: projectTeams.projectId, setId: sql<string | null>`team_set_id`, trade: sql<string | null>`trade` })
        .from(projectTeams)
        .where(eq(projectTeams.companyId, companyId)),
    [] as { order: string | null; project: string | null; setId: string | null; trade: string | null }[],
  );
  return new Map(rows.map((r) => [(r.order ?? r.project)!, { setId: r.setId, trade: r.trade }]));
}

/** The production form (trade) of each project whose team has one. */
export async function projectTrades(tx: Tx, companyId: string): Promise<Map<string, string>> {
  const links = await projectTeamLinks(tx, companyId);
  return new Map([...links].filter(([, l]) => !!l.trade).map(([k, l]) => [k, l.trade!]));
}

/** The trade of the first team set this person is in (their usual form), or null. */
export async function myTeamTrade(tx: Tx, ctx: Pick<SessionContext, 'companyId' | 'membershipId'>): Promise<string | null> {
  const sets = (await listTeamSets(tx, ctx.companyId)) ?? [];
  return sets.find((s) => s.trade && s.memberIds.includes(ctx.membershipId))?.trade ?? null;
}

type Person = { id: string; name: string; role: string; boss: string | null; email: string };

const first = (name: string) => name.split(/\s+/)[0] || name;

/**
 * Teams the company already works as, from who reports to whom: each lead with their crew (the
 * people under them who lead nobody), and the chain above them up to the GM.
 * A company with no reporting lines yet gets one team of everyone. Sets already saved with the
 * same people are left out.
 */
export function suggestFrom(people: Person[], saved: TeamSet[], tradeOf: (ids: string[]) => string | null): TeamSuggestion[] {
  const byId = new Map(people.map((p) => [p.id, p]));
  const under = new Map<string, Person[]>();
  for (const p of people) if (p.boss && byId.has(p.boss)) (under.get(p.boss) ?? under.set(p.boss, []).get(p.boss)!).push(p);
  const workers = people.filter((p) => !OVERSEER.has(p.role));
  // A lead has people of their own who lead nobody (their crew). A boss of leads with no crew of
  // their own is "above" those teams instead; one with both leads a team of their own crew too.
  const crewOf = (id: string) => (under.get(id) ?? []).filter((r) => !OVERSEER.has(r.role) && !(under.get(r.id) ?? []).length);
  const leads = workers.filter((p) => crewOf(p.id).length > 0);
  const key = (ids: string[]) => [...ids].sort().join(',');
  const taken = new Set(saved.map((s) => key(s.memberIds)));
  const out: TeamSuggestion[] = [];
  for (const lead of leads.sort((a, b) => a.name.localeCompare(b.name))) {
    const crew = crewOf(lead.id);
    const above: Person[] = [];
    for (let b = lead.boss ? byId.get(lead.boss) : undefined; b && !OVERSEER.has(b.role) && !above.includes(b) && b.id !== lead.id; b = b.boss ? byId.get(b.boss) : undefined) above.push(b);
    const ids = [lead.id, ...crew.map((p) => p.id), ...above.map((p) => p.id)];
    if (taken.has(key(ids))) continue;
    taken.add(key(ids));
    const login = crew.filter((p) => !isNoLogin(p.email)).length;
    out.push({
      name: `Team ${first(lead.name)}`,
      trade: tradeOf(ids),
      memberIds: ids,
      why: `${lead.name} and the ${crew.length} ${crew.length === 1 ? 'person' : 'people'} who report to them${crew.length > login ? ` (${crew.length - login} crew without a login)` : ''}${above.length ? `, with ${above.map((p) => p.name).join(' and ')} above` : ''}.`,
    });
  }
  if (!leads.length && workers.length >= 2 && !taken.has(key(workers.map((p) => p.id))))
    out.push({
      name: 'Main team',
      trade: tradeOf(workers.map((p) => p.id)),
      memberIds: workers.map((p) => p.id),
      why: 'Nobody reports to anyone yet, so everyone works as one team. Set bosses in Approval workflows to split teams.',
    });
  return out;
}

/** The trade most of these people's work orders were on (a good guess for a suggested set). */
async function usualTrades(tx: Tx, companyId: string): Promise<Map<string, Map<string, number>>> {
  const rows = await tx
    .transaction((sp) => sp.execute(sql`select created_by as who, trade, count(*)::int as n from prod_work_orders where company_id = ${companyId}::uuid and created_by is not null group by 1, 2`))
    .then((r) => (r as unknown as { rows?: { who: string; trade: string; n: number }[] }).rows ?? (r as unknown as { who: string; trade: string; n: number }[]))
    .catch(() => [] as { who: string; trade: string; n: number }[]);
  const by = new Map<string, Map<string, number>>();
  for (const r of rows) (by.get(r.who) ?? by.set(r.who, new Map()).get(r.who)!).set(r.trade, r.n);
  return by;
}

/** Saved sets, suggestions, and each project's link (Home > Project teams). */
export async function teamSetsOverview(tx: Tx, ctx: SessionContext) {
  if (!canManageTeams(ctx)) throw new Error('Only the GM or a company admin can set up teams');
  const saved = await listTeamSets(tx, ctx.companyId);
  if (saved === null) return { ready: false as const, sets: [], suggestions: [], links: {} as Record<string, { setId: string | null; trade: string | null }> };
  const people = (
    await tx
      .select({ id: memberships.id, name: users.name, role: memberships.role, boss: memberships.supervisorId, email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.status, 'active')))
  ).map((p) => ({ ...p, role: String(p.role) }));
  const usual = await usualTrades(tx, ctx.companyId);
  const tradeOf = (ids: string[]) => {
    const sum = new Map<string, number>();
    for (const id of ids) for (const [t, n] of usual.get(id) ?? []) sum.set(t, (sum.get(t) ?? 0) + n);
    return [...sum].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const active = new Set(people.map((p) => p.id));
  return {
    ready: true as const,
    // People who left drop out of a set's list.
    sets: saved.map((s) => ({ ...s, memberIds: s.memberIds.filter((id) => active.has(id)) })),
    suggestions: suggestFrom(people, saved, tradeOf),
    links: Object.fromEntries(await projectTeamLinks(tx, ctx.companyId)),
  };
}

function cleanTrade(trade: string | null | undefined) {
  const t = (trade ?? '').trim();
  if (!t) return null;
  if (!TRADE.test(t)) throw new Error('Choose one of your production forms');
  return t;
}

async function checkMembers(tx: Tx, companyId: string, ids: string[]) {
  if (!ids.length) throw new Error('Put at least one person in the team');
  const ok = await tx
    .select({ id: memberships.id, role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.companyId, companyId), eq(memberships.status, 'active')));
  const known = new Map(ok.map((m) => [m.id, String(m.role)]));
  if (ids.some((id) => !known.has(id))) throw new Error('Someone in the team has left the company. Reload the page.');
  return ids.filter((id) => !OVERSEER.has(known.get(id)!));
}

/** Projects that use this set (to keep them in step with it). */
async function projectsOfSet(tx: Tx, companyId: string, setId: string) {
  const links = await projectTeamLinks(tx, companyId);
  return [...links].filter(([, l]) => l.setId === setId).map(([key]) => key);
}

/** Creates or changes a team set. Projects that use it get the new people and form too. */
export async function saveTeamSet(tx: Tx, ctx: ActionContext, input: { id?: string | null; name: string; trade?: string | null; memberIds: string[] }) {
  if (!canManageTeams(ctx)) throw new Error('Only the GM or a company admin can set up teams');
  const name = input.name.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (name.length < 2) throw new Error('Give the team a name, e.g. Team A, fabrication');
  const trade = cleanTrade(input.trade);
  const ids = await checkMembers(tx, ctx.companyId, [...new Set(input.memberIds)].slice(0, 300));
  if (!ids.length) throw new Error('The GM and company admins see every project already: put the people who do the work in the team');
  const saved = await listTeamSets(tx, ctx.companyId);
  if (!saved) throw new Error('Teams switch on after the latest database update (pnpm db:migrate).');
  if (saved.some((s) => s.id !== input.id && s.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a team called ${name}`);
  let id = input.id ?? null;
  if (id) {
    if (!saved.some((s) => s.id === id)) throw new Error('Team not found. Reload the page.');
    await tx
      .update(teamSets)
      .set({ name, trade, memberIds: ids, updatedAt: new Date() })
      .where(and(eq(teamSets.id, id), eq(teamSets.companyId, ctx.companyId)));
  } else {
    id = (await tx.insert(teamSets).values({ companyId: ctx.companyId, name, trade, memberIds: ids, createdBy: ctx.membershipId }).returning({ id: teamSets.id }))[0].id;
  }
  // Keep its projects in step: same people, same form.
  const keys = await projectsOfSet(tx, ctx.companyId, id);
  for (const key of keys) await applyTo(tx, ctx, key, { id, trade, memberIds: ids });
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'team.set',
    entity: 'team_sets',
    entityId: id,
    data: { summary: [`${name}: ${ids.length} people${trade ? `, ${trade}` : ''}${keys.length ? `; ${keys.length} project${keys.length > 1 ? 's' : ''} updated` : ''}`] },
    requestId: ctx.requestId,
  });
  return { id, projects: keys.length };
}

/** Removes a team set. Its projects keep their people (they are no longer linked to it). */
export async function deleteTeamSet(tx: Tx, ctx: ActionContext, input: { id: string }) {
  if (!canManageTeams(ctx)) throw new Error('Only the GM or a company admin can set up teams');
  const [s] = await tx
    .delete(teamSets)
    .where(and(eq(teamSets.id, input.id), eq(teamSets.companyId, ctx.companyId)))
    .returning({ name: teamSets.name });
  if (!s) throw new Error('Team not found. Reload the page.');
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'team.set.delete',
    entity: 'team_sets',
    entityId: input.id,
    data: { summary: [`${s.name} removed`] },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}

async function kindOf(tx: Tx, companyId: string, key: string): Promise<ProjectKind> {
  const so = await tx
    .transaction((sp) => sp.execute(sql`select 1 from sales_orders where id = ${key}::uuid and company_id = ${companyId}::uuid`))
    .then((r) => ((r as unknown as { rows?: unknown[] }).rows ?? (r as unknown as unknown[])).length > 0)
    .catch(() => false);
  return so ? 'sales' : 'own';
}

/** Puts a set's people on a project and links it (set and trade). */
async function applyTo(tx: Tx, ctx: ActionContext, key: string, set: { id: string; trade: string | null; memberIds: string[] }, kind?: ProjectKind) {
  await saveTeam(tx, ctx, { kind: kind ?? (await kindOf(tx, ctx.companyId, key)), key, memberIds: set.memberIds });
  await tx.execute(
    sql`update project_teams set team_set_id = ${set.id}::uuid, trade = ${set.trade} where company_id = ${ctx.companyId}::uuid and (sales_order_id = ${key}::uuid or project_id = ${key}::uuid)`,
  );
}

/** A project takes a team set in one click: its people, and its production form. */
export async function applyTeamSet(tx: Tx, ctx: ActionContext, input: { kind: ProjectKind; key: string; setId: string }) {
  if (!canManageTeams(ctx)) throw new Error('Only the GM or a company admin can set up project teams');
  const set = ((await listTeamSets(tx, ctx.companyId)) ?? []).find((s) => s.id === input.setId);
  if (!set) throw new Error('Team not found. Reload the page.');
  // People who left since the set was saved drop out.
  const active = new Set(
    (
      await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.status, 'active')))
    ).map((m) => m.id),
  );
  const ids = set.memberIds.filter((id) => active.has(id));
  if (!ids.length) throw new Error(`Nobody in ${set.name} still works here. Edit the team first.`);
  await applyTo(tx, ctx, input.key, { id: set.id, trade: set.trade, memberIds: ids }, input.kind);
  return { name: set.name, people: ids.length, trade: set.trade };
}

/** A project's team was changed by hand: it no longer follows a set (its form stays). */
export async function unlinkProject(tx: Tx, companyId: string, key: string) {
  await safe(tx, (sp) => sp.execute(sql`update project_teams set team_set_id = null where company_id = ${companyId}::uuid and (sales_order_id = ${key}::uuid or project_id = ${key}::uuid)`), null);
}

/** Changes the production form of one project's team (without changing its people). */
export async function setProjectTrade(tx: Tx, ctx: ActionContext, input: { key: string; trade: string | null }) {
  if (!canManageTeams(ctx)) throw new Error('Only the GM or a company admin can set up project teams');
  const trade = cleanTrade(input.trade);
  await tx.execute(sql`update project_teams set trade = ${trade} where company_id = ${ctx.companyId}::uuid and (sales_order_id = ${input.key}::uuid or project_id = ${input.key}::uuid)`);
  return { ok: true as const };
}

/**
 * Puts people on, or takes them off, the teams of several projects (People and portals). Adding to a
 * project that was open to everyone starts its team, so from then on only the team sees it. The last
 * person of a team cannot be taken off here: without a team the project would be open to everyone.
 */
export async function changeTeams(tx: Tx, ctx: ActionContext, input: { memberIds: string[]; add: string[]; remove: string[] }) {
  if (!canManageTeams(ctx)) throw new Error('Only the GM or a company admin can set up project teams');
  if (!input.add.length && !input.remove.length) return;
  const { projects: all, ready } = await teamsOverview(tx, ctx);
  if (!ready) throw new Error('Project teams switch on after the latest database update.');
  for (const key of new Set([...input.add, ...input.remove])) {
    const p = all.find((x) => x.key === key);
    if (!p) throw new Error('Project not found. Reload the page.');
    const next = input.add.includes(key) ? [...new Set([...p.members, ...input.memberIds])] : p.members.filter((m) => !input.memberIds.includes(m));
    if (next.length === p.members.length) continue;
    if (!next.length) throw new Error(`Nobody would be left on the team of ${p.number} ${p.title}, and it would open to everyone. Add someone else to it first.`);
    await saveTeam(tx, ctx, { kind: p.kind, key, memberIds: next });
    // Changed by hand: the project no longer follows a team set.
    await unlinkProject(tx, ctx.companyId, key);
  }
}
