'use server';
import { revalidatePath } from 'next/cache';
import { runAction } from '@orbit/core/next';
import { setLeaveRoute, setTimesheetWorkflow } from '@/company-admin/approvals';

export async function setTimesheetWorkflowAction(input: { workflowDefinitionId: string }) {
  const res = await runAction((tx, ctx) => setTimesheetWorkflow(tx, ctx, input));
  revalidatePath('/manage/company/approvals');
  return res;
}

export async function setLeaveRouteAction(input: { route: string }) {
  const res = await runAction((tx, ctx) => setLeaveRoute(tx, ctx, input));
  revalidatePath('/manage/company/approvals');
  return res;
}
