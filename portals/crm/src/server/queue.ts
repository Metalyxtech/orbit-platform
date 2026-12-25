import { eq } from 'drizzle-orm';
import type { ApprovalFlow } from '@orbit/core/portals';
import type { SessionContext } from '@orbit/core';
import { crmSettings, type Tx } from '@orbit/db';
import { isBoss } from '../config';
import { crmManifest } from '../manifest';
import { myRole, notReady } from './shared';
import { agenda, overdueCount } from './tasks';
import { portalsNeedingWork } from './portals';
import { newLeads } from './leads';
import { discountList, pendingDiscounts } from './units';

/** Before migration 0052 the menu simply has no numbers. */
async function safe<T>(tx: Tx, fallback: T, fn: (sp: Tx) => Promise<T>) {
  try {
    return await tx.transaction((sp) => fn(sp as unknown as Tx));
  } catch (err) {
    if (notReady(err)) return fallback;
    throw err;
  }
}
/** Discount requests waiting for this manager (the menu badge). */
export const countMyQueue = (tx: Tx, ctx: SessionContext) => safe(tx, 0, async (sp) => (isBoss(await myRole(sp, ctx)) ? pendingDiscounts(sp, ctx) : 0));

export const myQueue = (tx: Tx, ctx: SessionContext) =>
  safe(tx, [] as { id: string; title: string; detail: string; href: string; urgent?: boolean }[], async (sp) => {
    const me = await myRole(sp, ctx);
    if (me !== 'exec' && !isBoss(me)) return [];
    const base = `/${crmManifest.id}`;
    const asks = isBoss(me) ? (await discountList(sp, ctx)).rows.filter((r) => r.status === 'pending') : [];
    const late = (await overdueCount(sp, ctx)) ? (await agenda(sp, ctx)).open.filter((t) => t.late).slice(0, 20) : [];
    const fresh = await newLeads(sp, ctx);
    const sites = me === 'admin' ? await portalsNeedingWork(sp, ctx) : [];
    return [
      ...fresh.map((l) => ({ id: `l:${l.id}`, title: `New lead: ${l.name}`, detail: `From ${l.source}${l.requirement ? `, ${l.requirement.slice(0, 80)}` : ''}`, href: `${base}/leads/view?id=${l.id}` })),
      ...sites.map((p) => ({ id: `p:${p.id}`, title: `${p.name}: leads are not arriving`, detail: p.why, href: `${base}/admin/connect` })),
      ...asks.map((r) => ({ id: `d:${r.id}`, title: `Discount request: ${r.pct}% on ${r.unitNo}`, detail: `${r.by} for ${r.lead}`, href: `${base}/approvals` })),
      ...late.map((t) => ({ id: `t:${t.id}`, title: t.title, detail: 'Follow-up overdue', href: t.leadId ? `${base}/leads/view?id=${t.leadId}` : `${base}/calendar`, urgent: true })),
    ];
  });

/** Company admin > Approval workflows. */
export async function approvalFlows(tx: Tx, companyId: string): Promise<ApprovalFlow[]> {
  const limit = await safe(tx, 2, async (sp) => (await sp.select({ n: crmSettings.discountLimit }).from(crmSettings).where(eq(crmSettings.companyId, companyId)))[0]?.n ?? 2);
  return [{ id: 'crm.discount', name: 'Discount to a buyer', steps: ['Sales manager'], note: `Up to ${limit}% needs no approval`, start: 'Sales executive asks for a higher discount', who: [[{ kind: 'portal_role', portal: crmManifest.id, role: 'manager' }, { kind: 'company_role', role: 'company_admin' }]], edit: { href: `/${crmManifest.id}/admin/settings`, label: 'Change the limit' } }];
}
