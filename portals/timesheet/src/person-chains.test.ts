import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '@orbit/core/workflow';
import { chainsFrom, matrixFromChains } from './server/person-chains';

const step = (approver: WorkflowDefinition['steps'][number]['approver'], extra = {}) => ({ id: 's', name: 's', approver, slaHours: 48, ...extra });

describe('person approval chains', () => {
  it('reads each person’s chain, showing the supervisor by name', () => {
    const def = { steps: [step({ type: 'supervisor' }), step({ type: 'project_managers' }, { when: { field: 'overtimeHours', op: 'gt', value: 6 } })] } as WorkflowDefinition;
    const r = chainsFrom(def, [
      { id: 'a', supervisorId: 'b' },
      { id: 'c', supervisorId: null },
    ]);
    expect(r.chains).toEqual({ a: ['person:b', 'pm'], c: ['sup', 'pm'] });
    expect(r.conditional).toBe(true);
  });
  it('round-trips through the matrix', () => {
    const m = matrixFromChains({ a: ['sup', 'person:x'], b: ['sup'], c: [] });
    expect(m.levels).toHaveLength(2);
    expect(m.rows.map((r) => r.membershipId)).toEqual(['*', 'a']);
    const def = {
      steps: m.levels.map((_, j) => step({ type: 'matrix', cells: Object.fromEntries(m.rows.filter((r) => r.cells[j]).map((r) => [r.membershipId, r.cells[j]!])) })),
    } as WorkflowDefinition;
    expect(
      chainsFrom(def, [
        { id: 'a', supervisorId: 's' },
        { id: 'z', supervisorId: 's' },
      ]).chains,
    ).toEqual({ a: ['person:s', 'person:x'], z: ['person:s'] });
  });
  it('limits chains to four approvals', () => {
    expect(() => matrixFromChains({ a: ['sup', 'pm', 'role:management', 'role:company_admin', 'person:x'] })).toThrow('Four');
  });
});
