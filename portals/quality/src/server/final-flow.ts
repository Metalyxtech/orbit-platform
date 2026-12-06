import { z } from 'zod';
import { audit, type ActionContext } from '@orbit/core';
import type { Tx } from '@orbit/db';
import { FINAL_APPROVER_ROLES, finalApproversOf, roleLabel, type FinalApprover } from '../config';
import { loadConfig, saveConfig } from './shared';

// Who gives final approval of an inspection report, in order (Company admin > Approval workflows).
// The QC engineer always inspects first; reports already waiting carry on. No approvers = the QC
// engineer's report is final (small companies).

const input = z.array(z.enum(FINAL_APPROVER_ROLES as [FinalApprover, ...FinalApprover[]])).max(6);
const named = (roles: FinalApprover[]) => (roles.length ? roles.map(roleLabel).join(' → ') : 'none (the QC engineer’s report is final)');

export async function setFinalApprovers(tx: Tx, ctx: ActionContext, raw: string[]) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change quality settings');
  const roles = input.parse(raw);
  const old = await loadConfig(tx, ctx.companyId);
  if (JSON.stringify(finalApproversOf(old)) === JSON.stringify(roles)) return { ok: true as const };
  await saveConfig(tx, ctx.companyId, { ...old, finalApprovers: roles });
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'quality.settings',
    entity: 'qc_settings',
    entityId: ctx.companyId,
    data: { summary: [`Final approval: ${named(finalApproversOf(old))} → ${named(roles)}`] },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}
