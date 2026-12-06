import type { ApprovalFlow } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import type { ApprovalLevel, ProcConfig } from '../config';
import { loadConfig } from './shared';

const money = (cur: string, v: number) => `${cur}${Math.round(v).toLocaleString('en-IN')}`;

function levelSteps(cfg: ProcConfig, kind: 'pr' | 'po') {
  return cfg.levels
    .filter((l: ApprovalLevel) => l[kind])
    .sort((a, b) => a.min - b.min)
    .map((l) => (l.min > 0 ? `${l.name} (from ${money(cfg.money.currency, l.min)})` : l.name));
}

/** Purchase's approval routes, for Company admin > Approval workflows. */
export async function approvalFlows(tx: Tx, companyId: string): Promise<ApprovalFlow[]> {
  const cfg = await loadConfig(tx, companyId);
  const edit = { href: '/procurement/admin/approvals', label: 'Approval rules' };
  const note = 'Every level the value reaches signs off, lowest first.';
  return [
    {
      id: 'procurement.pr',
      name: 'Material requisition',
      steps: cfg.flow.pr_approval ? levelSteps(cfg, 'pr') : [],
      note: cfg.flow.pr_approval ? note : 'Requisition approval is switched off in Purchase workflow.',
      edit,
    },
    {
      id: 'procurement.po',
      name: 'Purchase order',
      steps: cfg.flow.po_approval ? levelSteps(cfg, 'po') : [],
      note: cfg.flow.po_approval ? note : 'PO approval is switched off in Purchase workflow.',
      edit,
    },
  ];
}
