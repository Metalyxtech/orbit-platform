import { z } from 'zod';
import { audit, type ActionContext } from '@orbit/core';
import type { Tx } from '@orbit/db';
import { MR_APPROVER_ROLES, mrApproversOf, roleLabel, type MrApprover } from '../config';
import { loadConfig, saveConfig } from './shared';

// Who approves buying on a material request, in order (Company admin > Approval workflows).
// Requests already waiting on a role keep going: a role taken out hands them straight on.

const input = z.array(z.enum(MR_APPROVER_ROLES as [MrApprover, ...MrApprover[]])).max(MR_APPROVER_ROLES.length);

export async function setMrApprovers(tx: Tx, ctx: ActionContext, raw: string[]) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change production settings');
  const roles = input.parse(raw);
  if (new Set(roles).size !== roles.length) throw new Error('Each production role approves a material request once');
  const old = await loadConfig(tx, ctx.companyId);
  if (JSON.stringify(mrApproversOf(old)) === JSON.stringify(roles)) return { ok: true as const };
  await saveConfig(tx, ctx.companyId, { ...old, mrApprovers: roles });
  const text = (r: MrApprover[]) => (r.length ? r.map(roleLabel).join(' → ') : 'nobody (straight to Purchase)');
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'production.settings',
    entity: 'prod_settings',
    entityId: ctx.companyId,
    data: { summary: [`Material request approvers: ${text(mrApproversOf(old))} → ${text(roles)}`] },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}
