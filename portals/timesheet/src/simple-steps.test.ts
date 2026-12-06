import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '@orbit/core/workflow';
import { simpleSteps } from './server/approval-flows';

const step = (approver: WorkflowDefinition['steps'][number]['approver'], extra = {}) => ({ id: 's', name: 's', approver, slaHours: 48, ...extra });

describe('simpleSteps', () => {
  it('reads rules, roles, people and one-cell matrices', () => {
    const def: WorkflowDefinition = {
      steps: [
        step({ type: 'supervisor' }),
        step({ type: 'matrix', cells: { '*': { type: 'person', membershipId: 'm1' } } }),
        step({ type: 'role', role: 'company_admin' }),
        step({ type: 'project_managers' }),
      ],
    } as WorkflowDefinition;
    expect(simpleSteps(def)).toEqual(['supervisor', 'person:m1', 'role:company_admin', 'project_managers']);
  });
  it('gives null for conditions or per-person rows', () => {
    expect(simpleSteps({ steps: [step({ type: 'supervisor' }, { when: { field: 'overtimeHours', op: 'gt', value: 6 } })] } as WorkflowDefinition)).toBeNull();
    expect(simpleSteps({ steps: [step({ type: 'matrix', cells: { '*': { type: 'supervisor' }, m2: { type: 'project_managers' } } })] } as WorkflowDefinition)).toBeNull();
  });
  it('loose mode keeps conditional steps and the everyone cell', () => {
    const def = {
      steps: [
        step({ type: 'supervisor' }, { when: { field: 'overtimeHours', op: 'gt', value: 6 } }),
        step({ type: 'matrix', cells: { '*': { type: 'project_managers' }, m2: { type: 'supervisor' } } }),
      ],
    } as WorkflowDefinition;
    expect(simpleSteps(def, true)).toEqual(['supervisor', 'project_managers']);
  });
});
