import type { ApprovalFlow } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import { loadConfig } from './shared';

/** Production's approval routes, for Company admin > Approval workflows. */
export async function approvalFlows(tx: Tx, companyId: string): Promise<ApprovalFlow[]> {
  const cfg = await loadConfig(tx, companyId);
  const edit = { href: '/production/admin/settings', label: 'Production settings' };
  return [
    {
      id: 'production.release',
      name: 'Work order release',
      steps: cfg.requireRelease ? ['Production manager'] : [],
      note: cfg.requireRelease ? 'The floor starts once the manager releases it.' : 'Work orders go straight to the shop floor.',
      edit,
    },
    {
      id: 'production.mr',
      name: 'Material request',
      steps: ['Production store (stock check)', 'Production engineer', 'Production manager'],
      note: 'What the store cannot cover goes to Purchase as a requisition.',
      edit,
    },
    {
      id: 'production.final_qc',
      name: 'Dispatch',
      steps: cfg.requireFinalQc ? ['Final QC passed'] : [],
      note: cfg.requireFinalQc ? 'Nothing dispatches before the final QC report passes.' : 'Final QC before dispatch is switched off.',
      edit,
    },
  ];
}
