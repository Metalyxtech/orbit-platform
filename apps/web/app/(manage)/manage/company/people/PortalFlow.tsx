'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, Icon, useToast } from '@orbit/ui';
import type { FlowEditors } from '@/company-admin/approvals';
import type { PeopleData } from '@/company-admin/people';
import { savePurchaseLevelsAction } from '../actions';
import { saveSimpleTimesheetFlowAction, setLeaveRouteAction } from '../approvals/actions';

// The approval flow of one portal as a bar: Starts → 1 → 2 → Done. "+ Add approval" adds a
// step, "−" removes one, Save puts it in use. Each portal saves through its own rules.

type Option = { value: string; label: string; group?: string };
type Spec = {
  start: string;
  steps: string[];
  options: Option[];
  max: number;
  note?: string;
  save: (steps: string[]) => Promise<{ ok: boolean; error?: string }>;
};

function FlowBar({ title, spec }: { title: string; spec: Spec }) {
  const toast = useToast();
  const router = useRouter();
  const [steps, setSteps] = useState(spec.steps);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  // After a save the page refreshes with the new steps: start again from them.
  const saved = JSON.stringify(spec.steps);
  useEffect(() => setSteps(JSON.parse(saved) as string[]), [saved]);
  const changed = JSON.stringify(steps) !== saved;
  const label = (v: string) => spec.options.find((o) => o.value === v)?.label ?? v;
  const groups = [...new Set(spec.options.map((o) => o.group ?? ''))];

  async function save() {
    if (!steps.length) return toast('Keep at least one approval step', 'bad');
    setBusy(true);
    const res = await spec.save(steps);
    setBusy(false);
    if (!res.ok) return toast(res.error ?? 'Could not save', 'bad');
    toast(`${title} saved. New requests follow it.`);
    router.refresh();
  }

  return (
    <div className="o-panel o-pf">
      <div className="o-pf-head">
        <div>
          <h2>{title}</h2>
          <p className="muted">Add a step with “+ Add approval”. Take one out with “−”. Then Save.</p>
        </div>
        <div className="o-row" style={{ gap: 6 }}>
          {changed && (
            <Button size="small" onClick={() => setSteps(spec.steps)} disabled={busy}>
              Discard
            </Button>
          )}
          <Button size="small" variant="primary" disabled={!changed || busy} onClick={save}>
            {busy ? 'Saving…' : 'Save flow'}
          </Button>
        </div>
      </div>
      <ol className="o-pf-bar" aria-label={title}>
        <li className="o-pf-step start">
          <Icon name="user" size={13} /> {spec.start}
        </li>
        {steps.map((s, i) => (
          <li key={`${s}-${i}`} className="o-pf-pair">
            <span className="o-pf-arrow" aria-hidden>
              <Icon name="right" size={14} />
            </span>
            <span className="o-pf-step">
              <b>{i + 1}</b> {label(s)}
              <button type="button" className="o-pf-minus" aria-label={`Remove step ${i + 1}: ${label(s)}`} onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}>
                −
              </button>
            </span>
          </li>
        ))}
        <li className="o-pf-pair">
          <span className="o-pf-arrow" aria-hidden>
            <Icon name="right" size={14} />
          </span>
          {steps.length >= spec.max ? (
            <span className="faint" style={{ fontSize: 12 }}>
              {spec.max} steps at most
            </span>
          ) : adding ? (
            <select
              className="o-select o-pf-add"
              autoFocus
              defaultValue=""
              aria-label="Who approves at the new step"
              onChange={(e) => {
                if (e.target.value) setSteps((x) => [...x, e.target.value]);
                setAdding(false);
              }}
              onBlur={() => setAdding(false)}
            >
              <option value="">Who approves?</option>
              {groups.map((g) => {
                const opts = spec.options.filter((o) => (o.group ?? '') === g);
                return g ? (
                  <optgroup key={g} label={g}>
                    {opts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                ) : (
                  opts.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))
                );
              })}
            </select>
          ) : (
            <button type="button" className="o-pf-plus" onClick={() => setAdding(true)}>
              + Add approval
            </button>
          )}
        </li>
        <li className="o-pf-pair">
          <span className="o-pf-arrow" aria-hidden>
            <Icon name="right" size={14} />
          </span>
          <span className="o-pf-step done">
            <Icon name="check" size={12} /> Done
          </span>
        </li>
      </ol>
      {spec.note && <p className="faint o-pf-note">{spec.note}</p>}
    </div>
  );
}

/** Timesheet: who checks the week, step by step (rules or named people). */
function timesheetSpec(flows: NonNullable<FlowEditors['timesheet']>, people: PeopleData['people'], roleNames: Record<string, string>): Spec {
  const named = (role: string, group: string) => people.filter((p) => p.status === 'active' && p.role === role).map((p) => ({ value: `person:${p.membershipId}`, label: p.name, group }));
  return {
    start: 'Worker sends hours',
    steps: flows.steps ?? [],
    max: 4,
    note: !flows.conditions ? 'Applies to timesheets sent from now on.' : 'Your current flow has extra conditions (like a step only for overtime). Saving here makes every step always apply.',
    options: [
      { value: 'supervisor', label: 'Their supervisor', group: 'By rule' },
      { value: 'project_managers', label: 'Project manager of the job', group: 'By rule' },
      { value: 'role:management', label: `Manager (${roleNames.management ?? 'Management'})`, group: 'By rule' },
      { value: 'role:company_admin', label: roleNames.company_admin ?? 'Company admin', group: 'By rule' },
      ...named('supervisor', 'Supervisors'),
      ...named('project_manager', 'Engineers and project managers'),
      ...named('management', 'Managers'),
      ...named('company_admin', 'Company admins'),
    ],
    save: (steps) => saveSimpleTimesheetFlowAction({ steps }),
  };
}

/** Purchase: approval levels by purchase role; existing value limits stay with their level. */
function purchaseSpec(flows: NonNullable<FlowEditors['procurement']>, roles: { id: string; label: string }[]): Spec {
  const approvers = roles.filter((r) => !['gm', 'requester', 'admin'].includes(r.id));
  const roleLabel = (id: string) => roles.find((r) => r.id === id)?.label ?? id;
  return {
    start: 'Site engineer asks for material',
    steps: flows.levels.map((l) => l.role),
    max: 8,
    note: `Each step approves requisitions and purchase orders. Value limits (for example “from ${flows.currency}1,00,000”) are set in Purchase > Approval rules.${!flows.prOn && !flows.poOn ? ' Approvals are switched off in Purchase workflow.' : ''}`,
    options: approvers.map((r) => ({ value: r.id, label: r.label })),
    save: (steps) => {
      const left = [...flows.levels];
      const levels = steps.map((role, i) => {
        const at = left.findIndex((l) => l.role === role);
        if (at >= 0) return left.splice(at, 1)[0];
        return { id: `l${i + 1}${Date.now().toString(36)}`, name: roleLabel(role), role, min: 0, pr: true, po: true };
      });
      return savePurchaseLevelsAction({ levels });
    },
  };
}

/** HR leave: supervisor, HR, or either one; the four leave routes. */
const HR_ROUTE: Record<string, string[]> = { either: ['either'], supervisor: ['sup'], hr: ['hr'], supervisor_hr: ['sup', 'hr'] };
function hrSpec(flows: NonNullable<FlowEditors['hr']>): Spec {
  return {
    start: 'Worker asks for leave',
    steps: HR_ROUTE[flows.route] ?? ['either'],
    max: 2,
    note: 'Leave can go to the supervisor, to HR, to the supervisor then HR, or to whichever of them decides first.',
    options: [
      { value: 'sup', label: 'Supervisor' },
      { value: 'hr', label: 'HR officer' },
      { value: 'either', label: 'Supervisor or HR (first one decides)' },
    ],
    save: async (steps) => {
      const route = Object.entries(HR_ROUTE).find(([, s]) => s.join() === steps.join())?.[0];
      if (!route) return { ok: false, error: 'Leave can be: Supervisor, HR, Supervisor then HR, or Supervisor or HR.' };
      return setLeaveRouteAction({ route });
    },
  };
}

const SETTINGS: Record<string, string> = { sales: '/sales/admin/settings', production: '/production/admin/settings', quality: '/quality/admin/settings' };

export function PortalFlow({ portal, flows, data }: { portal: PeopleData['portals'][number]; flows: FlowEditors | null; data: PeopleData }) {
  if (portal.id === 'timesheet' && flows?.timesheet) return <FlowBar title="Timesheet approval flow" spec={timesheetSpec(flows.timesheet, data.people, data.roleNames)} />;
  if (portal.id === 'procurement' && flows?.procurement && portal.roles) return <FlowBar title="Purchase approval flow" spec={purchaseSpec(flows.procurement, portal.roles)} />;
  if (portal.id === 'hr' && flows?.hr) return <FlowBar title="Leave approval flow" spec={hrSpec(flows.hr)} />;
  return (
    <div className="o-panel o-pf o-row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
      <span className="muted" style={{ fontSize: 13 }}>
        See who approves in {portal.name} step by step on Approval workflows.
      </span>
      <span className="o-row" style={{ gap: 6 }}>
        <Link className="o-btn small" href="/manage/company/approvals">
          Approval workflows
        </Link>
        {SETTINGS[portal.id] && (
          <Link className="o-btn small" href={SETTINGS[portal.id]}>
            {portal.name} settings
          </Link>
        )}
      </span>
    </div>
  );
}
