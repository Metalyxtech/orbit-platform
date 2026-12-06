import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { approvalOverview } from '@/company-admin/approvals';
import { ApprovalsClient } from './ApprovalsClient';

export const dynamic = 'force-dynamic';

/** Company admin > Approval workflows: who approves what, in every portal, in one place. */
export default async function ApprovalWorkflows() {
  const s = await getSession();
  if (s.state !== 'ok' || s.ctx.role !== 'company_admin') redirect('/manage');
  const d = await query((tx, ctx) => approvalOverview(tx, ctx));
  return <ApprovalsClient {...d} />;
}
