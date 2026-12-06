import type { ApprovalFlow, ApproverRef } from '@orbit/core/portals';
import type { ApproverRule, WorkflowDefinition } from '@orbit/core/workflow';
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
    case 'matrix': {
      // A matrix with only "everyone else" is one approver for all: show who it is.
      const keys = Object.keys(rule.cells);
      return keys.length === 1 && keys[0] === '*' ? refOf(rule.cells['*']) : { kind: 'matrix' };
    }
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

/**
 * The workflow in use as simple step choices ('supervisor', 'project_managers', 'role:x',
 * 'person:id'), or null when it has conditions or per-person rows the simple builder cannot show.
 */
export function simpleSteps(def: WorkflowDefinition, loose = false): string[] | null {
  const out: string[] = [];
  for (const st of def.steps) {
    // Loose: keep a conditional step as an always-on step (to start an editor from).
    if (st.when && !loose) return null;
    let r: ApproverRule = st.approver;
    if (r.type === 'matrix') {
      const keys = Object.keys(r.cells);
      if (loose ? !r.cells['*'] : keys.length !== 1 || keys[0] !== '*') return null;
      r = r.cells['*'];
    }
    if (r.type === 'supervisor' || r.type === 'project_managers') out.push(r.type);
    else if (r.type === 'role') out.push(`role:${r.role}`);
    else if (r.type === 'person') out.push(`person:${r.membershipId}`);
    else return null;
  }
  return out;
}

/** The workflow in use and the ones to choose from (Company admin > Approval workflows). */
export async function workflowChoice(tx: Tx, companyId: string) {
  const current = await boundWorkflow(tx, companyId);
  const options = await listWorkflows(tx);
  return {
    currentId: current.id,
    simple: simpleSteps(current.definition),
    loose: simpleSteps(current.definition, true),
    options: options.map((o) => ({ id: o.id, name: o.name, description: o.description, steps: o.steps, custom: o.custom })),
  };
}
