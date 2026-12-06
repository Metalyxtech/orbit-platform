import type { ApprovalFlow, ApproverRef } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import { LEAVE_ROUTES } from '../config';
import { leaveRoute } from './route';

/** HR's approval routes, for Company admin > Approval workflows (the leave route is changed there). */
export async function approvalFlows(tx: Tx, companyId: string): Promise<ApprovalFlow[]> {
  const id = await leaveRoute(tx, companyId);
  const now = LEAVE_ROUTES.find((r) => r.id === id) ?? LEAVE_ROUTES[0];
  const SUP: ApproverRef = { kind: 'supervisor' };
  const HR: ApproverRef[] = [
    { kind: 'portal_role', portal: 'hr', role: 'hr' },
    { kind: 'portal_role', portal: 'hr', role: 'admin' },
  ];
  const who: Record<string, ApproverRef[][]> = { either: [[SUP, ...HR]], supervisor: [[SUP]], hr: [HR], supervisor_hr: [[SUP], HR] };
  return [
    {
      id: 'hr.leave',
      name: 'Leave requests',
      steps: now.steps,
      start: 'Worker asks for leave',
      who: who[now.id],
      note: `${now.name}: ${now.detail} Leave HR records for someone is approved at once.`,
    },
  ];
}
