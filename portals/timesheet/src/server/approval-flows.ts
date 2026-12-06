import type { ApprovalFlow } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import { listWorkflows } from './admin';
import { boundWorkflow } from './shared';

/** Timesheet's approval routes, for Company admin > Approval workflows. */
export async function approvalFlows(tx: Tx, companyId: string): Promise<ApprovalFlow[]> {
  const wf = await boundWorkflow(tx, companyId);
  const conditional = wf.definition.steps.filter((s) => s.when && s.reason).map((s) => `${s.name}: ${s.reason!.toLowerCase()}`);
  return [
    {
      id: 'timesheet.week',
      name: 'Weekly timesheet',
      // A step that runs only sometimes says when, as in the workflow choices below.
      steps: wf.definition.steps.map((s) => (s.when && s.reason ? `${s.name} (${s.reason.toLowerCase()})` : s.name)),
      note: `Workflow: ${wf.name}.${conditional.length ? ' Steps with a reason run only when it applies.' : ''}`,
      edit: { href: '/timesheet/admin/workflow', label: 'Approval matrix (advanced)' },
    },
    {
      id: 'timesheet.overtime',
      name: 'Overtime asked in advance',
      steps: ['Supervisor (who rosters them)'],
      note: 'Approved overtime is expected on the week, so it does not hold the timesheet up.',
      edit: { href: '/timesheet/roster', label: 'Roster' },
    },
  ];
}

/** The workflow in use and the ones to choose from (Company admin > Approval workflows). */
export async function workflowChoice(tx: Tx, companyId: string) {
  const current = await boundWorkflow(tx, companyId);
  const options = await listWorkflows(tx);
  return { currentId: current.id, options: options.map((o) => ({ id: o.id, name: o.name, description: o.description, steps: o.steps, custom: o.custom })) };
}
