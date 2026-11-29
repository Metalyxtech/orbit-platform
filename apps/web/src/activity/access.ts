import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { SessionContext } from '@orbit/core';
import { memberships, projectMembers, projectTeamMembers, projectTeams, projects, type Tx } from '@orbit/db';

// Who can search and what they see. The GM (management) and company admins see the whole company.
// Project managers see the projects they lead or are on, those projects' people, and the people who
// report to them. Everyone else has no search.

export const canSearch = (ctx: Pick<SessionContext, 'role'>) => ctx.role === 'management' || ctx.role === 'company_admin' || ctx.role === 'project_manager';
export const seesAll = (ctx: Pick<SessionContext, 'role'>) => ctx.role === 'management' || ctx.role === 'company_admin';

export interface Reach {
  all: boolean;
  people: Set<string>;
  projects: Set<string>;
  orders: Set<string>;
}

/** What a project manager may open (everything for the GM and admins). */
export async function reachOf(tx: Tx, ctx: SessionContext): Promise<Reach> {
  if (seesAll(ctx))
    return {
      all: true,
      people: new Set(),
      projects: new Set(),
      orders: new Set(),
    };
  const own = await tx
    .select({ id: projects.id })
    .from(projects)
    .leftJoin(projectMembers, eq(projectMembers.projectId, projects.id))
    .where(and(eq(projects.companyId, ctx.companyId), or(eq(projects.pmId, ctx.membershipId), eq(projectMembers.membershipId, ctx.membershipId))));
  const teams = await tx
    .select({
      id: projectTeams.id,
      order: projectTeams.salesOrderId,
      project: projectTeams.projectId,
    })
    .from(projectTeams)
    .innerJoin(projectTeamMembers, eq(projectTeamMembers.teamId, projectTeams.id))
    .where(and(eq(projectTeams.companyId, ctx.companyId), eq(projectTeamMembers.membershipId, ctx.membershipId)));
  const projectIds = new Set([...own.map((p) => p.id), ...teams.map((t) => t.project).filter((x): x is string => !!x)]);
  const teamIds = teams.map((t) => t.id);
  const people = new Set<string>([ctx.membershipId]);
  if (projectIds.size) {
    for (const r of await tx
      .select({ m: projectMembers.membershipId })
      .from(projectMembers)
      .where(and(eq(projectMembers.companyId, ctx.companyId), inArray(projectMembers.projectId, [...projectIds]))))
      people.add(r.m);
  }
  if (teamIds.length) {
    for (const r of await tx
      .select({ m: projectTeamMembers.membershipId })
      .from(projectTeamMembers)
      .where(and(eq(projectTeamMembers.companyId, ctx.companyId), inArray(projectTeamMembers.teamId, teamIds))))
      people.add(r.m);
  }
  for (const r of await tx
    .select({ m: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.supervisorId, ctx.membershipId))))
    people.add(r.m);
  return {
    all: false,
    people,
    projects: projectIds,
    orders: new Set(teams.map((t) => t.order).filter((x): x is string => !!x)),
  };
}

/** SQL: true when the column's id is within reach (always true for the GM and admins). */
export const within = (reach: Reach, col: Parameters<typeof inArray>[0], set: Set<string>) => (reach.all ? sql`true` : set.size ? inArray(col, [...set]) : sql`false`);
