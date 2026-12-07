import type { ApprovalFlow, ApproverRef } from '@orbit/core/portals';
import { qualityOn } from '@orbit/core/quality';
import type { Tx } from '@orbit/db';
import { mrApproversOf, releaseApproversOf, roleLabel } from '../config';
import { loadConfig } from './shared';

const role = (portal: string, r: string): ApproverRef => ({ kind: 'portal_role', portal, role: r });

/** Production's approval routes, for Company admin > Approval workflows. */
export async function approvalFlows(tx: Tx, companyId: string): Promise<ApprovalFlow[]> {
  const cfg = await loadConfig(tx, companyId);
  const edit = { href: '/production/admin/settings', label: 'Production settings' };
  // Final QC is done in the Quality portal: without it, nothing waits before dispatch.
  const finalQc = cfg.requireFinalQc && (await qualityOn(tx, companyId));
  return [
    {
      id: 'production.release',
      name: 'Work order release',
      start: 'Production engineer plans the work order',
      doers: [{ label: 'Production engineer (plans the work order)', who: [role('production', 'engineer')] }],
      steps: releaseApproversOf(cfg).map(roleLabel),
      who: releaseApproversOf(cfg).map((r) => [role('production', r)]),
      note: cfg.requireRelease ? 'The floor starts once the manager releases it.' : 'Work orders go straight to the shop floor.',
      edit,
    },
    {
      id: 'production.mr',
      name: 'Material request',
      start: 'Shop-floor supervisor asks for material',
      doers: [{ label: 'Shop-floor supervisor (asks for material)', who: [role('production', 'supervisor')] }],
      steps: ['Production store (stock check)', ...mrApproversOf(cfg).map(roleLabel)],
      who: [[role('production', 'store')], ...mrApproversOf(cfg).map((r) => [role('production', r)])],
      note: 'What the store cannot cover goes to Purchase as a requisition.',
      edit,
    },
    {
      id: 'production.final_qc',
      name: 'Dispatch',
      start: 'Work is finished on the floor',
      steps: finalQc ? ['Final QC passed'] : [],
      who: finalQc ? [[role('quality', 'manager')]] : [],
      note: finalQc ? 'Nothing dispatches before the final QC report passes.' : cfg.requireFinalQc ? 'No Quality portal: finished work dispatches straight away.' : 'Final QC before dispatch is switched off.',
      edit,
    },
  ];
}
