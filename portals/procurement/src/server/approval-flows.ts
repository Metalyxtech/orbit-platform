import type { ApprovalFlow, ApproverRef } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import type { ApprovalLevel, ProcConfig } from '../config';
import { loadConfig } from './shared';

const money = (cur: string, v: number) => `${cur}${Math.round(v).toLocaleString('en-IN')}`;
const levels = (cfg: ProcConfig, kind: 'pr' | 'po') => cfg.levels.filter((l: ApprovalLevel) => l[kind]).sort((a, b) => a.min - b.min);
const levelSteps = (cfg: ProcConfig, kind: 'pr' | 'po') => levels(cfg, kind).map((l) => (l.min > 0 ? `${l.name} (from ${money(cfg.money.currency, l.min)})` : l.name));
const levelWho = (cfg: ProcConfig, kind: 'pr' | 'po'): ApproverRef[][] => levels(cfg, kind).map((l) => [{ kind: 'portal_role', portal: 'procurement', role: l.role }]);
const role = (r: string): ApproverRef => ({ kind: 'portal_role', portal: 'procurement', role: r });

/** Purchase's approval routes, for Company admin > Approval workflows. */
export async function approvalFlows(tx: Tx, companyId: string): Promise<ApprovalFlow[]> {
  const cfg = await loadConfig(tx, companyId);
  const edit = { href: '/procurement/admin/approvals', label: 'Approval rules' };
  const note = 'Every level the value reaches signs off, lowest first.';
  const pr = cfg.flow.pr_approval;
  const po = cfg.flow.po_approval;
  return [
    {
      id: 'procurement.pr',
      name: 'Material requisition',
      start: 'Site engineer asks for material',
      doers: [{ label: 'Site engineer (raises the request)', who: [role('requester')] }],
      steps: pr ? levelSteps(cfg, 'pr') : [],
      who: pr ? levelWho(cfg, 'pr') : [],
      note: pr ? note : 'Requisition approval is switched off in Purchase workflow.',
      edit,
    },
    {
      id: 'procurement.po',
      name: 'Purchase order',
      start: 'Purchase engineer picks the supplier',
      doers: [{ label: 'Purchase engineer (quotes and supplier)', who: [role('buyer')] }],
      steps: po ? levelSteps(cfg, 'po') : [],
      who: po ? levelWho(cfg, 'po') : [],
      note: po ? note : 'PO approval is switched off in Purchase workflow.',
      edit,
    },
  ];
}
