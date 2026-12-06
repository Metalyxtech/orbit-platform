import { z } from 'zod';
import type { ActionContext } from '@orbit/core';
import type { ApproverRef } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import { admin as procAdmin } from '@orbit/portal-procurement/server';
import { setMrApprovers, setReleaseApprovers } from '@orbit/portal-production/server';
import { setFinalApprovers } from '@orbit/portal-quality/server';
import { setQuoteApprovers } from '@orbit/portal-sales/server';

// Approval workflows > Across portals: the parts of a linked flow an admin can set as boxes, each
// box a role. Production's material request approvers, then Purchase's requisition and order
// approvers. Each portal keeps its own rules; this file only maps boxes onto them.

export type EditKey = 'production' | 'pr' | 'po' | 'release' | 'qcfinal' | 'quote';
/** Most boxes in one part of a flow. */
export const MAX_BOXES = 10;
/** Most boxes across the whole journey (all its editable parts together). */
export const MAX_JOURNEY_BOXES = 24;

// fixed = leading steps that always stay (shown locked); min = boxes that must remain; once = each role at most once.
const EDITABLE: Record<string, { key: EditKey; fixed: number; min: number; once?: boolean; roles: (portalRoles: string[]) => string[] }> = {
  // The production store's stock check stays first; then the approvers.
  'production.mr': { key: 'production', fixed: 1, min: 0, once: true, roles: () => ['engineer', 'manager'] },
  'production.release': { key: 'release', fixed: 0, min: 0, roles: () => ['engineer', 'manager'] },
  'procurement.pr': { key: 'pr', fixed: 0, min: 0, roles: (all) => all.filter((r) => !['admin', 'gm', 'qc'].includes(r)) },
  'procurement.po': { key: 'po', fixed: 0, min: 0, roles: (all) => all.filter((r) => !['admin', 'gm', 'qc'].includes(r)) },
  // The QC engineer always inspects first; then the final approvers.
  // No boxes = the QC engineer's report is final.
  'quality.inspection': { key: 'qcfinal', fixed: 1, min: 0, roles: () => ['inspector', 'manager'] },
  // No boxes = a ready quotation is approved at once.
  'sales.quote': { key: 'quote', fixed: 0, min: 0, roles: () => ['manager', 'accounts', 'estimator'] },
};

export type EditPart = { key: EditKey; fixed: number; min: number; once: boolean; roles: string[]; options: { id: string; label: string; names: string[] }[] };

/** The box editor for a flow, or null when it is fixed. */
export function editPart(flowId: string, who: ApproverRef[][], portalRoles: { id: string; label: string }[], holders: (role: string) => string[]): EditPart | null {
  const e = EDITABLE[flowId];
  if (!e) return null;
  const ids = e.roles(portalRoles.map((r) => r.id));
  const roles = who.slice(e.fixed).flatMap((refs) => refs.flatMap((r) => (r.kind === 'portal_role' ? [r.role] : [])).slice(0, 1));
  return { key: e.key, fixed: e.fixed, min: e.min, once: !!e.once, roles, options: ids.map((id) => ({ id, label: portalRoles.find((r) => r.id === id)?.label ?? id, names: holders(id) })) };
}

const input = z.object({
  production: z.array(z.string()).max(MAX_BOXES).optional(),
  pr: z.array(z.string()).max(MAX_BOXES).optional(),
  po: z.array(z.string()).max(MAX_BOXES).optional(),
  release: z.array(z.string()).max(MAX_BOXES).optional(),
  qcfinal: z.array(z.string()).max(MAX_BOXES).optional(),
  quote: z.array(z.string()).max(MAX_BOXES).optional(),
});

/** Saves the boxes of one linked flow: each portal's part through that portal's own rules. */
export async function saveLinkedFlow(tx: Tx, ctx: ActionContext, raw: z.input<typeof input>) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change approval workflows');
  const v = input.parse(raw);
  const total = Object.values(v).reduce((n, r) => n + (r?.length ?? 0), 0);
  if (total > MAX_JOURNEY_BOXES) throw new Error(`${MAX_JOURNEY_BOXES} approval boxes at most in one flow`);
  if (v.production) await setMrApprovers(tx, ctx, v.production);
  if (v.pr) await procAdmin.saveApprovalChain(tx, ctx, { kind: 'pr', roles: v.pr as never });
  if (v.po) await procAdmin.saveApprovalChain(tx, ctx, { kind: 'po', roles: v.po as never });
  if (v.release) await setReleaseApprovers(tx, ctx, v.release);
  if (v.qcfinal) await setFinalApprovers(tx, ctx, v.qcfinal);
  if (v.quote) await setQuoteApprovers(tx, ctx, v.quote);
  return { ok: true as const };
}
