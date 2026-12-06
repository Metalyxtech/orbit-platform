import type { ApprovalFlow } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import { LEAVE_ROUTES } from '../config';
import { leaveRoute } from './route';

/** HR's approval routes, for Company admin > Approval workflows (the leave route is changed there). */
export async function approvalFlows(tx: Tx, companyId: string): Promise<ApprovalFlow[]> {
  const id = await leaveRoute(tx, companyId);
  const now = LEAVE_ROUTES.find((r) => r.id === id) ?? LEAVE_ROUTES[0];
  return [{ id: 'hr.leave', name: 'Leave requests', steps: now.steps, note: `${now.name}: ${now.detail} Leave HR records for someone is approved at once.` }];
}
