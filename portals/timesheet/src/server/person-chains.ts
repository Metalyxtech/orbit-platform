import { effectiveRule, type CellRule, type Condition, type WorkflowDefinition } from '@orbit/core/workflow';
import type { Tx } from '@orbit/db';
import { saveCustomWorkflow, type CustomWorkflowInput } from './admin';
import { boundWorkflow } from './shared';
import type { ActionContext } from '@orbit/core';

// Who approves each person's timesheet, one chain per person: ['person:<id>', 'pm', ...].
// Tokens: 'sup' (their supervisor), 'pm' (project manager of the job), 'role:<role>' (anyone with
// that company role), 'person:<membership id>'. Saved as the company's approval matrix.

export type ChainToken = string;
export type ChainPerson = { id: string; supervisorId: string | null };

/** Whether a step's condition lets it run for this submitter. 'maybe' = depends on the week (overtime). */
function applies(c: Condition | undefined, id: string): boolean | 'maybe' {
  if (!c) return true;
  if ('all' in c) {
    const r = c.all.map((x) => applies(x, id));
    return r.includes(false) ? false : r.includes('maybe') ? 'maybe' : true;
  }
  if ('any' in c) {
    const r = c.any.map((x) => applies(x, id));
    return r.includes(true) ? true : r.includes('maybe') ? 'maybe' : false;
  }
  if ('submitter' in c) return c.submitter === 'in' ? c.ids.includes(id) : !c.ids.includes(id);
  return 'maybe';
}

function tokenOf(rule: CellRule, p: ChainPerson): ChainToken {
  switch (rule.type) {
    case 'supervisor':
      return p.supervisorId ? `person:${p.supervisorId}` : 'sup';
    case 'project_managers':
      return 'pm';
    case 'role':
      return `role:${rule.role}`;
    case 'person':
      return `person:${rule.membershipId}`;
  }
}

/** Each person's chain under a workflow; `conditional` says some steps only run sometimes (overtime). */
export function chainsFrom(def: WorkflowDefinition, people: ChainPerson[]) {
  let conditional = false;
  const chains: Record<string, ChainToken[]> = {};
  for (const p of people) {
    const out: ChainToken[] = [];
    for (const st of def.steps) {
      const a = applies(st.when, p.id);
      if (a === false) continue;
      if (a === 'maybe') conditional = true;
      const rule = effectiveRule(st.approver, { submitterId: p.id });
      if (rule) out.push(tokenOf(rule, p));
    }
    chains[p.id] = out;
  }
  return { chains, conditional };
}

function cellOf(t: ChainToken): NonNullable<CustomWorkflowInput['rows'][number]['cells'][number]> {
  if (t === 'sup') return { type: 'supervisor' };
  if (t === 'pm') return { type: 'project_managers' };
  if (t.startsWith('role:')) return { type: 'role', role: t.slice(5) as 'company_admin' };
  if (t.startsWith('person:')) return { type: 'person', membershipId: t.slice(7) };
  throw new Error('Choose who approves at every step');
}

/**
 * The approval matrix for these chains. Everyone not listed (and new people) goes to their
 * supervisor. A chain that is just ['sup'] needs no row of its own.
 */
export function matrixFromChains(chains: Record<string, ChainToken[]>): CustomWorkflowInput {
  const own = Object.entries(chains).filter(([, c]) => c.length && !(c.length === 1 && c[0] === 'sup'));
  const levels = Math.max(1, ...own.map(([, c]) => c.length));
  if (levels > 4) throw new Error('Four approvals at most for one person');
  if (own.length > 499) throw new Error('Too many people with their own approvers (499 at most)');
  const pad = (c: ChainToken[]) => Array.from({ length: levels }, (_, j) => (c[j] ? cellOf(c[j]) : null));
  return {
    name: 'Approvers per person',
    levels: Array.from({ length: levels }, (_, j) => ({ name: `Approval ${j + 1}`, overtimeAbove: null, slaHours: 48 })),
    rows: [{ membershipId: '*', cells: pad(['sup']) }, ...own.map(([id, c]) => ({ membershipId: id, cells: pad(c) }))],
  };
}

export async function personChains(tx: Tx, companyId: string, people: ChainPerson[]) {
  return chainsFrom((await boundWorkflow(tx, companyId)).definition, people);
}

export async function savePersonChains(tx: Tx, ctx: ActionContext, chains: Record<string, ChainToken[]>) {
  return saveCustomWorkflow(tx, ctx, matrixFromChains(chains));
}
