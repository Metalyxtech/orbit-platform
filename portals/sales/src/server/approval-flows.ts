import type { ApprovalFlow } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';

/** Sales' approval routes, for Company admin > Approval workflows. Who the sales managers are is set in Sales settings. */
export async function approvalFlows(_tx: Tx, _companyId: string): Promise<ApprovalFlow[]> {
  const edit = { href: '/sales/admin/settings', label: 'Sales settings' };
  return [
    {
      id: 'sales.quote',
      name: 'Quotation (price and discount)',
      steps: ['Sales manager'],
      note: 'A sales manager’s own quotation is approved as they send it. The GM can stop any enquiry and comment.',
      edit,
    },
    { id: 'sales.order', name: 'Sales order (won)', steps: ['Sales manager confirms'], note: 'The order becomes the project in Timesheet and Purchase as soon as it is won.', edit },
  ];
}
