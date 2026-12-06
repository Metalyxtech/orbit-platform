import type { ApprovalFlow } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import { finalApproversOf, roleLabel } from '../config';
import { loadConfig } from './shared';

/** Quality's approval routes, for Company admin > Approval workflows. */
export async function approvalFlows(tx: Tx, companyId: string): Promise<ApprovalFlow[]> {
  const final = finalApproversOf(await loadConfig(tx, companyId));
  return [
    {
      id: 'quality.inspection',
      name: 'Inspection report',
      start: 'Material arrives or work is finished',
      steps: [final.length ? 'QC engineer / inspector' : 'QC engineer / inspector (final)', ...final.map((r, i) => (i === final.length - 1 ? `${roleLabel(r)} (final)` : roleLabel(r)))],
      who: [[{ kind: 'portal_role', portal: 'quality', role: 'inspector' }], ...final.map((r) => [{ kind: 'portal_role' as const, portal: 'quality', role: r }])],
      note: 'Receipts from Purchase and final checks from Production come here.',
      edit: { href: '/quality/admin/settings', label: 'Quality settings' },
    },
  ];
}
