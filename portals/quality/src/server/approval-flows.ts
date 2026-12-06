import type { ApprovalFlow } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';

/** Quality's approval routes, for Company admin > Approval workflows. */
export async function approvalFlows(_tx: Tx, _companyId: string): Promise<ApprovalFlow[]> {
  return [
    {
      id: 'quality.inspection',
      name: 'Inspection report',
      steps: ['QC engineer / inspector', 'QC manager (final)'],
      note: 'Receipts from Purchase and final checks from Production come here.',
      edit: { href: '/quality/admin/settings', label: 'Quality settings' },
    },
  ];
}
