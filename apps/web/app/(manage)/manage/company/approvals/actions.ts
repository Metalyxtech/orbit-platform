'use server';
import { revalidatePath } from 'next/cache';
import { runAction } from '@orbit/core/next';
import { saveApprovalChains } from '@/company-admin/approval-chains';
import { saveSimpleTimesheetFlow, setLeaveRoute, setTimesheetWorkflow } from '@/company-admin/approvals';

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

export async function saveSimpleTimesheetFlowAction(input: { steps: string[] }) {
  const res = await runAction((tx, ctx) => saveSimpleTimesheetFlow(tx, ctx, input));
  revalidatePath('/manage/company/approvals');
  return res;
}

export async function saveApprovalChainsAction(input: { chains: Record<string, string[]> }) {
  const res = await runAction((tx, ctx) => saveApprovalChains(tx, ctx, input));
  revalidatePath('/manage/company/approvals');
  return res;
}
