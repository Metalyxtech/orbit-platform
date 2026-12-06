import { and, eq, inArray } from 'drizzle-orm';
import { approvalSteps, type Tx } from '@orbit/db';
import type { ActionContext } from './session';

// Approval boxes: a portal stage that one role used to approve (release a work order, final QC,
// approve a quotation) can have several roles, in order (Company admin > Approval workflows).
// The portal keeps the list of roles in its settings and its own status ("waiting for release");
// this module counts how many boxes have signed, so each portal asks "whose turn is it?".
// Before migration 0046 runs, the table is missing: every stage then behaves as one box (as before).

/** Whose turn it is: the role of the next unsigned box (the last box if the list got shorter). */
export function turnOf(roles: readonly string[], step: number): string | null {
  if (!roles.length) return null;
  return roles[Math.min(step, roles.length - 1)];
}

/** How many boxes have signed, per record (missing = 0). */
export async function stepsOf(tx: Tx, entity: string, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const rows = await tx
    .transaction((sp) =>
      sp
        .select({ id: approvalSteps.entityId, step: approvalSteps.step })
        .from(approvalSteps)
        .where(and(eq(approvalSteps.entity, entity), inArray(approvalSteps.entityId, ids))),
    )
    .catch(() => []);
  return new Map(rows.map((r) => [r.id, r.step]));
}
export async function stepOf(tx: Tx, entity: string, id: string): Promise<number> {
  return (await stepsOf(tx, entity, [id])).get(id) ?? 0;
}

/** The record enters (or goes back to) its first box: nobody has signed. */
export async function resetSteps(tx: Tx, companyId: string, entity: string, id: string) {
  await tx
    .transaction((sp) =>
      sp
        .insert(approvalSteps)
        .values({ companyId, entity, entityId: id, step: 0, signed: [] })
        .onConflictDoUpdate({ target: [approvalSteps.entity, approvalSteps.entityId], set: { step: 0, signed: [], updatedAt: new Date() } }),
    )
    .catch(() => undefined);
}

/**
 * The current box signs. Returns the role of the next box, or null when this was the last box
 * (the stage is approved). The caller checks the person holds the role whose turn it is.
 */
export async function signStep(tx: Tx, ctx: Pick<ActionContext, 'companyId' | 'membershipId'>, entity: string, id: string, roles: readonly string[]): Promise<string | null> {
  if (roles.length <= 1) return null;
  return tx
    .transaction((sp) => sign(sp as Tx, ctx, entity, id, roles))
    .catch((e: unknown) => {
      // No table yet (database update not run): one box, as before.
      if (String((e as { code?: string })?.code ?? '') === '42P01' || /approval_steps/.test(String(e))) return null;
      throw e;
    });
}
async function sign(tx: Tx, ctx: Pick<ActionContext, 'companyId' | 'membershipId'>, entity: string, id: string, roles: readonly string[]): Promise<string | null> {
  const [row] = await tx
    .select()
    .from(approvalSteps)
    .where(and(eq(approvalSteps.entity, entity), eq(approvalSteps.entityId, id)))
    .for('update');
  const step = Math.min(row?.step ?? 0, Math.max(roles.length - 1, 0));
  const signed = [...(row?.signed ?? []), { role: roles[step] ?? '', by: ctx.membershipId, at: new Date().toISOString() }];
  const next = step + 1;
  await tx
    .insert(approvalSteps)
    .values({ companyId: ctx.companyId, entity, entityId: id, step: next, signed })
    .onConflictDoUpdate({ target: [approvalSteps.entity, approvalSteps.entityId], set: { step: next, signed, updatedAt: new Date() } });
  return next < roles.length ? roles[next] : null;
}
