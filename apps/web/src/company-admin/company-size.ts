import { z } from 'zod';
import type { ActionContext } from '@orbit/core';
import type { Tx } from '@orbit/db';
import { adminCoversIn, coverableRoles, setAdminCover } from './admin-covers';
import type { ApprovalSetup } from './approval-chains';
import { saveLinkedFlow, type EditKey } from './linked-flows';
import { peopleAndPortals } from './people';

// Approval workflows > Company size: one choice sets every portal's approval boxes to suit the
// company. A small company (owner, a supervisor, one engineer) gets one box per flow, and the owner
// (company admin) takes every role nobody else holds. Bigger companies get more boxes. Each flow can
// still be changed by hand afterwards; the page then shows "Custom". Only the flows of the portals the
// company uses are touched, through the same savers as the box editor.

export type SizeId = 'owner' | 'small' | 'growing' | 'large';

export const SIZES: { id: SizeId; name: string; who: string; detail: string; flows: Record<EditKey, string[]> }[] = [
  {
    id: 'owner',
    name: 'Small team, no sign-offs',
    who: 'Owner runs the work, nobody to check technical steps',
    detail: 'No approval steps: material requests, orders, work orders, QC reports and quotations go straight on. The owner still sees everything and can stop any process with a comment.',
    flows: { production: [], release: [], pr: [], po: [], qcfinal: [], quote: [] },
  },
  {
    id: 'small',
    name: 'Small team',
    who: 'Owner, a supervisor, one or two engineers',
    detail: 'One approval in each flow. The owner (company admin) approves and takes every role nobody else holds.',
    flows: { production: ['manager'], release: ['manager'], pr: ['manager'], po: ['manager'], qcfinal: ['manager'], quote: ['manager'] },
  },
  {
    id: 'growing',
    name: 'Growing company',
    who: 'Engineers and a manager in each department',
    detail: 'The engineer checks first, then the manager approves. Purchase, quality and quotes stay with the manager.',
    flows: { production: ['engineer', 'manager'], release: ['engineer', 'manager'], pr: ['manager'], po: ['manager'], qcfinal: ['manager'], quote: ['manager'] },
  },
  {
    id: 'large',
    name: 'Large company',
    who: 'Separate engineers, managers, inspectors and accounts',
    detail: 'Two checks where it matters: engineer then manager, inspector then QC manager, manager then accounts.',
    flows: {
      production: ['engineer', 'manager'],
      release: ['engineer', 'manager'],
      pr: ['buyer', 'manager'],
      po: ['manager', 'accounts'],
      qcfinal: ['inspector', 'manager'],
      quote: ['manager', 'accounts'],
    },
  },
];

type Part = ApprovalSetup['linked'][number]['parts'][number];

/** The flows a company can set, by key, with the roles each one offers and has now. */
function editable(setup: ApprovalSetup) {
  const out = new Map<EditKey, NonNullable<Part['edit']>>();
  for (const cards of Object.values(setup.portalFlows)) for (const c of cards) for (const p of c.parts) if (p.edit) out.set(p.edit.key, p.edit);
  return out;
}

/** The preset's boxes for one flow, keeping only roles that flow offers (at least its minimum). */
function boxesFor(size: (typeof SIZES)[number], key: EditKey, edit: NonNullable<Part['edit']>) {
  const offered = new Set(edit.options.map((o) => o.id));
  const roles = size.flows[key].filter((r) => offered.has(r));
  if (roles.length >= edit.min) return roles;
  return offered.has('manager') ? ['manager'] : edit.options.slice(0, edit.min).map((o) => o.id);
}

/** Which size the company's flows match now (null: set by hand). */
export function currentSize(setup: ApprovalSetup): SizeId | null {
  const flows = editable(setup);
  if (!flows.size) return null;
  const match = SIZES.find((s) => [...flows].every(([key, edit]) => JSON.stringify(boxesFor(s, key, edit)) === JSON.stringify(edit.roles)));
  return match?.id ?? null;
}

/** Sets every flow the company uses to the chosen size; company admins take the approving roles nobody holds (a small team's: every role). */
export async function applyCompanySize(tx: Tx, ctx: ActionContext, setup: ApprovalSetup, raw: { size: string }) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change approval workflows');
  const { size: id } = z.object({ size: z.enum(['owner', 'small', 'growing', 'large']) }).parse(raw);
  const size = SIZES.find((s) => s.id === id)!;
  // One flow at a time: each flow is checked on its own rules (and the box limit is per flow).
  for (const [key, edit] of editable(setup)) await saveLinkedFlow(tx, ctx, { [key]: boxesFor(size, key, edit) });
  let covered = 0;
  // Who holds each role in each portal, besides admins.
  const people = (await peopleAndPortals(tx, ctx)).people.filter((p) => p.status === 'active');
  const parts = Object.values(setup.portalFlows).flatMap((cards) => cards.flatMap((c) => c.parts));
  for (const portal of setup.roleBased) {
    const mine = parts.filter((p) => p.portal === portal.id && p.edit);
    const held = new Set(people.filter((p) => p.role !== 'company_admin' && p.access[portal.id] === 'on').map((p) => p.portalRole[portal.id]));
    // The roles that approve or act there now, and those the new boxes use.
    const used = new Set([...portal.roles.map((r) => r.id), ...mine.flatMap((p) => size.flows[p.edit!.key])]);
    // In a small team the owner does every job nobody holds (buying, store, inspection); bigger companies only approvals.
    const gaps = coverableRoles(portal.id).filter((r) => (id === 'small' || id === 'owner' || used.has(r)) && !held.has(r));
    const covers = await adminCoversIn(tx, ctx, portal.id);
    for (const a of portal.admins)
      for (const role of gaps)
        if (!covers.get(a.id)?.includes(role)) {
          await setAdminCover(tx, ctx, { membershipId: a.id, portal: portal.id, role, on: true });
          covers.set(a.id, [...(covers.get(a.id) ?? []), role]);
          covered++;
        }
  }
  return { ok: true as const, covered };
}
