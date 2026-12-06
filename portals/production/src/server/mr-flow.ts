import { z } from 'zod';
import { audit, type ActionContext } from '@orbit/core';
import type { Tx } from '@orbit/db';
import { MR_APPROVER_ROLES, mrApproversOf, RELEASE_APPROVER_ROLES, releaseApproversOf, roleLabel, type MrApprover, type ReleaseApprover } from '../config';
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

const releaseInput = z.array(z.enum(RELEASE_APPROVER_ROLES as [ReleaseApprover, ...ReleaseApprover[]])).max(6);

/** Who releases a work order, in order. None switches release off (work orders go straight to the floor). */
export async function setReleaseApprovers(tx: Tx, ctx: ActionContext, raw: string[]) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change production settings');
  const roles = releaseInput.parse(raw);
  const old = await loadConfig(tx, ctx.companyId);
  if (JSON.stringify(releaseApproversOf(old)) === JSON.stringify(roles)) return { ok: true as const };
  await saveConfig(tx, ctx.companyId, { ...old, requireRelease: roles.length > 0, releaseApprovers: roles });
  const text = (r: ReleaseApprover[]) => (r.length ? r.map(roleLabel).join(' → ') : 'off (straight to the floor)');
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'production.settings',
    entity: 'prod_settings',
    entityId: ctx.companyId,
    data: { summary: [`Work order release: ${text(releaseApproversOf(old))} → ${text(roles)}`] },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}
