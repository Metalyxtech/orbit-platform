import { z } from 'zod';
import { audit, type ActionContext } from '@orbit/core';
import type { Tx } from '@orbit/db';
import { QUOTE_APPROVER_ROLES, quoteApproversOf, roleLabel, type QuoteApprover } from '../config';
import { loadConfig, saveConfig } from './shared';

// Who approves a quotation, in order (Company admin > Approval workflows). Quotations already in
// approval carry on from where they are.

const input = z
  .array(z.enum(QUOTE_APPROVER_ROLES as [QuoteApprover, ...QuoteApprover[]]))
  .min(1, 'A quotation needs at least one approver')
  .max(6);

export async function setQuoteApprovers(tx: Tx, ctx: ActionContext, raw: string[]) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change sales settings');
  const roles = input.parse(raw);
  const old = await loadConfig(tx, ctx.companyId);
  if (JSON.stringify(quoteApproversOf(old)) === JSON.stringify(roles)) return { ok: true as const };
  await saveConfig(tx, ctx.companyId, { ...old, quoteApprovers: roles });
  await audit(tx, {
    companyId: ctx.companyId,
    actorId: ctx.membershipId,
    action: 'sales.settings',
    entity: 'sales_settings',
    entityId: ctx.companyId,
    data: { summary: [`Quotation approval: ${quoteApproversOf(old).map(roleLabel).join(' → ')} → ${roles.map(roleLabel).join(' → ')}`] },
    requestId: ctx.requestId,
  });
  return { ok: true as const };
}
