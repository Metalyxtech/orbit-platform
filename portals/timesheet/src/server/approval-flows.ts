import type { ApprovalFlow, ApproverRef } from '@orbit/core/portals';
import type { ApproverRule } from '@orbit/core/workflow';
import type { Tx } from '@orbit/db';
import { listWorkflows } from './admin';
import { boundWorkflow } from './shared';

/** Who a workflow step's rule points at, for the flow diagram. */
function refOf(rule: ApproverRule): ApproverRef {
  switch (rule.type) {
    case 'supervisor':
      return { kind: 'supervisor' };
    case 'project_managers':
      return { kind: 'project_managers' };
    case 'person':
      return { kind: 'person', membershipId: rule.membershipId };
    case 'matrix':
      return { kind: 'matrix' };
    case 'role':
      return rule.role === 'employee' ? { kind: 'company_role', role: 'company_admin' } : { kind: 'company_role', role: rule.role };
  }
}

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
      start: 'Worker sends the week’s hours',
      who: wf.definition.steps.map((s) => [refOf(s.approver)]),
    },
    {
      id: 'timesheet.overtime',
      name: 'Overtime asked in advance',
      steps: ['Supervisor (who rosters them)'],
      note: 'Approved overtime is expected on the week, so it does not hold the timesheet up.',
      edit: { href: '/timesheet/roster', label: 'Roster' },
      start: 'Worker asks for overtime before doing it',
      who: [[{ kind: 'supervisor' }]],
    },
  ];
}

/** The workflow in use and the ones to choose from (Company admin > Approval workflows). */
export async function workflowChoice(tx: Tx, companyId: string) {
  const current = await boundWorkflow(tx, companyId);
  const options = await listWorkflows(tx);
  return { currentId: current.id, options: options.map((o) => ({ id: o.id, name: o.name, description: o.description, steps: o.steps, custom: o.custom })) };
}
