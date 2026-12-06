import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { approvalSetup } from '@/company-admin/approval-chains';
import { ApprovalsClient } from './ApprovalsClient';

export const dynamic = 'force-dynamic';

/** Company admin > Approval workflows: each person's approvers, and who approves in each portal. */
export default async function ApprovalWorkflows() {
  const s = await getSession();
  if (s.state !== 'ok' || s.ctx.role !== 'company_admin') redirect('/manage');
  const setup = await query((tx, ctx) => approvalSetup(tx, ctx));
  return <ApprovalsClient setup={setup} />;
}
