import type { ApprovalFlow, ApproverRef } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';

const MANAGER: ApproverRef = { kind: 'portal_role', portal: 'sales', role: 'manager' };

/** Sales' approval routes, for Company admin > Approval workflows. Who the sales managers are is set in Sales settings. */
export async function approvalFlows(_tx: Tx, _companyId: string): Promise<ApprovalFlow[]> {
  const edit = { href: '/sales/admin/settings', label: 'Sales settings' };
  return [
    {
      id: 'sales.quote',
      name: 'Quotation (price and discount)',
      start: 'Sales executive prepares the quotation',
      steps: ['Sales manager'],
      who: [[MANAGER]],
      note: 'A sales manager’s own quotation is approved as they send it. The GM can stop any enquiry and comment.',
      edit,
    },
    {
      id: 'sales.order',
      name: 'Sales order (won)',
      start: 'Sales executive marks the enquiry won',
      steps: ['Sales manager confirms'],
      who: [[MANAGER]],
      note: 'The order becomes the project in Timesheet and Purchase as soon as it is won.',
      edit,
    },
  ];
}
