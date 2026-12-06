import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { companyFlows } from '@/company-admin/company-flows';
import { FlowsClient } from './FlowsClient';

export const dynamic = 'force-dynamic';

/** Home > Approval flows: the company's approval flows, read-only, for everyone in the company. */
export default async function ApprovalFlows() {
  const s = await getSession();
  if (s.state !== 'ok') redirect('/');
  const flows = await query((tx, ctx) => companyFlows(tx, ctx));
  return <FlowsClient flows={flows} admin={s.ctx.role === 'company_admin'} />;
}
