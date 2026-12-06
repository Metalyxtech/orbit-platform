import type { ApprovalFlow, ApproverRef } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import { quoteApproversOf, roleLabel } from '../config';
import { loadConfig } from './shared';

const MANAGER: ApproverRef = { kind: 'portal_role', portal: 'sales', role: 'manager' };
const sales = (role: string): ApproverRef => ({ kind: 'portal_role', portal: 'sales', role });

/** Sales' approval routes, for Company admin > Approval workflows. Who the sales managers are is set in Sales settings. */
export async function approvalFlows(tx: Tx, companyId: string): Promise<ApprovalFlow[]> {
  const quote = quoteApproversOf(await loadConfig(tx, companyId));
  const edit = { href: '/sales/admin/settings', label: 'Sales settings' };
  return [
    {
      id: 'sales.quote',
      name: 'Quotation (price and discount)',
      start: 'Sales executive prepares the quotation',
      doers: [
        { label: 'Sales executive (enquiry and quotation)', who: [sales('exec')] },
        { label: 'Estimator (costing)', who: [sales('estimator')] },
      ],
      steps: quote.map(roleLabel),
      who: quote.map((r) => [{ kind: 'portal_role' as const, portal: 'sales', role: r }]),
      note: quote.length
        ? 'A sales manager’s own quotation is approved as they send it. The GM can stop any enquiry and comment.'
        : 'No approval: a ready quotation is approved at once and can be sent.',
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
