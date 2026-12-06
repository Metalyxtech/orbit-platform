import { z } from 'zod';
import type { ActionContext } from '@orbit/core';
import type { ApproverRef } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import { admin as procAdmin } from '@orbit/portal-procurement/server';
import { setMrApprovers } from '@orbit/portal-production/server';

// Approval workflows > Across portals: the parts of a linked flow an admin can set as boxes, each
// box a role. Production's material request approvers, then Purchase's requisition and order
// approvers. Each portal keeps its own rules; this file only maps boxes onto them.

export type EditKey = 'production' | 'pr' | 'po';
/** Most boxes across one linked flow (all its editable parts together). */
export const MAX_BOXES = 10;

const EDITABLE: Record<string, { key: EditKey; fixed: number; roles: (portalRoles: string[]) => string[] }> = {
  // The production store's stock check stays first; then the approvers.
  'production.mr': { key: 'production', fixed: 1, roles: () => ['engineer', 'manager'] },
  'procurement.pr': { key: 'pr', fixed: 0, roles: (all) => all.filter((r) => !['admin', 'gm', 'qc'].includes(r)) },
  'procurement.po': { key: 'po', fixed: 0, roles: (all) => all.filter((r) => !['admin', 'gm', 'qc'].includes(r)) },
};

export type EditPart = { key: EditKey; fixed: number; roles: string[]; options: { id: string; label: string; names: string[] }[] };

/** The box editor for a flow, or null when it is fixed. */
export function editPart(flowId: string, who: ApproverRef[][], portalRoles: { id: string; label: string }[], holders: (role: string) => string[]): EditPart | null {
  const e = EDITABLE[flowId];
  if (!e) return null;
  const ids = e.roles(portalRoles.map((r) => r.id));
  const roles = who.slice(e.fixed).flatMap((refs) => refs.flatMap((r) => (r.kind === 'portal_role' ? [r.role] : [])).slice(0, 1));
  return { key: e.key, fixed: e.fixed, roles, options: ids.map((id) => ({ id, label: portalRoles.find((r) => r.id === id)?.label ?? id, names: holders(id) })) };
}

const input = z.object({
  production: z.array(z.string()).max(MAX_BOXES).optional(),
  pr: z.array(z.string()).max(MAX_BOXES).optional(),
  po: z.array(z.string()).max(MAX_BOXES).optional(),
});

/** Saves the boxes of one linked flow: each portal's part through that portal's own rules. */
export async function saveLinkedFlow(tx: Tx, ctx: ActionContext, raw: z.input<typeof input>) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change approval workflows');
  const v = input.parse(raw);
  const total = (v.production?.length ?? 0) + (v.pr?.length ?? 0) + (v.po?.length ?? 0);
  if (total > MAX_BOXES) throw new Error(`${MAX_BOXES} approval boxes at most in one flow`);
  if (v.production) await setMrApprovers(tx, ctx, v.production);
  if (v.pr) await procAdmin.saveApprovalChain(tx, ctx, { kind: 'pr', roles: v.pr as never });
  if (v.po) await procAdmin.saveApprovalChain(tx, ctx, { kind: 'po', roles: v.po as never });
  return { ok: true as const };
}
