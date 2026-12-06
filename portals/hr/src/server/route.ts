import { and, eq, inArray } from 'drizzle-orm';
import { audit, type ActionContext } from '@orbit/core';
import { hrLeaveEndorsed, hrSettings, type Tx } from '@orbit/db';
import { LEAVE_ROUTES, leaveRouteOf, type LeaveRoute } from '../config';

// How leave is approved in this company, and the supervisor sign-offs of the 'supervisor_hr' route.
// Both tables come with migration 0045: until it runs, leave keeps the original route (supervisor or
// HR, whoever decides first).

const missing = (err: unknown) => /hr_settings|hr_leave_endorsed/.test(String(err)) || (err as { cause?: { code?: string } })?.cause?.code === '42P01';

/** Runs a read in a savepoint so a missing table does not end the transaction. */
async function tolerant<T>(tx: Tx, read: (sp: Tx) => Promise<T>, fallback: T): Promise<T> {
  try {
    return await tx.transaction(read);
  } catch (err) {
    if (missing(err)) return fallback;
    throw err;
  }
}

export async function leaveRoute(tx: Tx, companyId: string): Promise<LeaveRoute> {
  const row = await tolerant(tx, async (sp) => (await sp.select({ route: hrSettings.leaveRoute }).from(hrSettings).where(eq(hrSettings.companyId, companyId)))[0], undefined);
  return leaveRouteOf(row?.route);
}

/** Company admin > Approval workflows. */
export async function setLeaveRoute(tx: Tx, ctx: ActionContext, route: string) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change approval workflows');
  const next = leaveRouteOf(route);
  if (next !== route) throw new Error('Choose how leave is approved');
  const before = await leaveRoute(tx, ctx.companyId);
  try {
    await tx.transaction((sp) =>
      sp
        .insert(hrSettings)
        .values({ companyId: ctx.companyId, leaveRoute: next })
        .onConflictDoUpdate({ target: hrSettings.companyId, set: { leaveRoute: next, updatedAt: new Date() } }),
    );
  } catch (err) {
    if (missing(err)) throw new Error('This needs the latest database update (0045). Ask SteelConnect360 support to run it.');
    throw err;
  }
  const name = (id: string) => LEAVE_ROUTES.find((r) => r.id === id)?.name ?? id;
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'hr.leave_route',
    entity: 'hr_settings',
    entityId: ctx.companyId,
    data: { summary: [`Leave approval: ${name(before)} → ${name(next)}`] },
    requestId: ctx.requestId,
  });
  return { ok: true as const, route: next };
}

/** Leave ids (of these) the supervisor has signed off. */
export async function endorsedIds(tx: Tx, companyId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await tolerant(
    tx,
    (sp) =>
      sp
        .select({ id: hrLeaveEndorsed.leaveId })
        .from(hrLeaveEndorsed)
        .where(and(eq(hrLeaveEndorsed.companyId, companyId), inArray(hrLeaveEndorsed.leaveId, ids))),
    [],
  );
  return new Set(rows.map((r) => r.id));
}

export async function endorse(tx: Tx, companyId: string, leaveId: string, by: string) {
  await tx.insert(hrLeaveEndorsed).values({ companyId, leaveId, endorsedBy: by }).onConflictDoNothing();
}

export type Side = { hr: boolean; supervisor: boolean };

/**
 * Who may decide a pending request now, by route. `side` is what I am for this person (HR staff or
 * company admin; their supervisor). `hasSupervisor`: the person has an active supervisor.
 * `askedBySupervisor`: their supervisor asked for it on their behalf (that counts as the sign-off).
 * Returns 'final' (approve or reject), 'endorse' (supervisor sign-off; HR approves next) or null.
 */
export function decisionFor(route: LeaveRoute, side: Side, s: { hasSupervisor: boolean; endorsed: boolean; askedBySupervisor: boolean }): 'final' | 'endorse' | null {
  const signedOff = s.endorsed || s.askedBySupervisor;
  switch (route) {
    case 'either':
      return side.hr || side.supervisor ? 'final' : null;
    case 'supervisor':
      if (side.supervisor) return 'final';
      return side.hr && (!s.hasSupervisor || s.askedBySupervisor) ? 'final' : null;
    case 'hr':
      return side.hr ? 'final' : null;
    case 'supervisor_hr':
      if (side.hr && (signedOff || !s.hasSupervisor || side.supervisor)) return 'final';
      return side.supervisor && !signedOff ? 'endorse' : null;
  }
}
