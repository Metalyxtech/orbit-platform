'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Icon, useToast } from '@orbit/ui';
import type { Approver } from '@/company-admin/approval-people';
import { saveSimpleTimesheetFlowAction } from './actions';

// "Who checks timesheets?" one step at a time: for each step pick a rule (the worker's own
// supervisor, the project manager) or the exact person, grouped as supervisors, engineers and
// project managers, managers and admins. Saved as the company's own flow and put in use.

const MAX = 4;

/** People in each group of the person list, in this order. */
const GROUPS: { label: string; roles: string[] }[] = [
  { label: 'Supervisors', roles: ['supervisor'] },
  { label: 'Engineers and project managers', roles: ['project_manager'] },
  { label: 'Managers (GM, owner, director)', roles: ['management'] },
  { label: 'Company admins', roles: ['company_admin'] },
  { label: 'Everyone else', roles: ['employee'] },
];

export function SimpleFlowBuilder({ people, current, roleNames }: { people: Approver[]; current: string[] | null; roleNames?: Record<string, string> }) {
  const toast = useToast();
  const router = useRouter();
  const start = current?.length ? current : ['supervisor'];
  const [steps, setSteps] = useState<string[]>(start);
  const [busy, setBusy] = useState(false);
  const changed = JSON.stringify(steps) !== JSON.stringify(start) || !current;
  const rn = (id: string, fallback: string) => roleNames?.[id] ?? fallback;

  const label = (v: string) => {
    if (v === 'supervisor') return 'Their own supervisor';
    if (v === 'project_managers') return 'Project manager of the job';
    if (v.startsWith('role:')) return `Any ${rn(v.slice(5), v.slice(5)).toLowerCase()}`;
    if (v.startsWith('person:')) return people.find((p) => p.id === v.slice(7))?.name ?? 'Choose a person';
    return 'Choose…';
  };
  const set = (i: number, v: string) => setSteps((s) => s.map((x, j) => (j === i ? v : x)));

  async function save() {
    if (steps.some((s) => !s)) return toast('Choose who checks at every step', 'bad');
    setBusy(true);
    const res = await saveSimpleTimesheetFlowAction({ steps });
    setBusy(false);
    if (!res.ok) return toast(res.error ?? 'Could not save', 'bad');
    toast('Saved. New timesheets follow this flow.');
    router.refresh();
  }

  return (
    <div className="o-sfb">
      <div>
        <strong style={{ fontSize: 14 }}>Choose who checks timesheets</strong>
        <p className="muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>
          Pick a person (or a rule) for each step, in order. Step 1 checks first. Then Save.
        </p>
      </div>
      <ol className="o-sfb-steps">
        <li className="o-sfb-row start">
          <span className="o-sfb-num" aria-hidden>
            <Icon name="user" size={13} />
          </span>
          <span>Worker sends the week’s hours</span>
        </li>
        {steps.map((v, i) => (
          <li key={i} className="o-sfb-row">
            <span className="o-sfb-num" aria-hidden>
              {i + 1}
            </span>
            <label className="o-sfb-pick">
              <span className="o-sfb-kicker">Step {i + 1}: who checks?</span>
              <select className="o-select" value={v} onChange={(e) => set(i, e.target.value)} aria-label={`Step ${i + 1}: who checks`}>
                <option value="">Choose…</option>
                <optgroup label="By rule">
                  <option value="supervisor">Their own supervisor (each worker’s boss)</option>
                  <option value="project_managers">Project manager of the job</option>
                  <option value="role:company_admin">Any {rn('company_admin', 'company admin').toLowerCase()}</option>
                  <option value="role:management">Any {rn('management', 'management').toLowerCase()}</option>
                </optgroup>
                {GROUPS.map((g) => {
                  const list = people.filter((p) => g.roles.includes(p.role)).sort((a, b) => a.name.localeCompare(b.name));
                  return list.length ? (
                    <optgroup key={g.label} label={g.label}>
                      {list.map((p) => (
                        <option key={p.id} value={`person:${p.id}`}>
                          {p.name}
                          {p.title ? ` · ${p.title}` : ''}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
              </select>
            </label>
            {steps.length > 1 && (
              <Button size="small" onClick={() => setSteps((s) => s.filter((_, j) => j !== i))} aria-label={`Remove step ${i + 1}`}>
                Remove
              </Button>
            )}
          </li>
        ))}
        <li className="o-sfb-row done">
          <span className="o-sfb-num" aria-hidden>
            <Icon name="check" size={13} />
          </span>
          <span>Approved</span>
        </li>
      </ol>
      <div className="o-row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {steps.length < MAX && (
          <Button size="small" onClick={() => setSteps((s) => [...s, ''])}>
            + Add another step
          </Button>
        )}
        <span style={{ flex: 1 }} />
        <span className="faint" style={{ fontSize: 12 }}>
          {steps.filter(Boolean).map(label).join(' → ')}
        </span>
        <Button size="small" variant="primary" disabled={busy || !changed} onClick={save}>
          {busy ? 'Saving…' : 'Save this flow'}
        </Button>
      </div>
      {!current && (
        <p className="faint" style={{ margin: 0, fontSize: 12 }}>
          Your flow now has extra conditions (like overtime). Saving here replaces it with these simple steps.
        </p>
      )}
    </div>
  );
}
