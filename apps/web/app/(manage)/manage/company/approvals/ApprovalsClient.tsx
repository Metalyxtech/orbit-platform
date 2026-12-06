'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, EmptyState, Icon, type IconName, useToast } from '@orbit/ui';
import type { ApprovalFlow } from '@orbit/core/portals';
import type { ApprovalPortal } from '@/company-admin/approvals';
import type { Approver, StepWho } from '@/company-admin/approval-people';
import { setLeaveRouteAction, setTimesheetWorkflowAction } from './actions';
import { FlowDiagram } from './FlowDiagram';
import { SimpleFlowBuilder } from './SimpleFlowBuilder';

type TsChoice = { currentId: string; simple: string[] | null; options: { id: string; name: string; description: string | null; steps: string[]; custom: boolean }[] } | null;
type HrChoice = { route: string; routes: { id: string; name: string; steps: string[]; detail: string }[] } | null;

const ICON: Record<string, IconName> = { timesheet: 'calendar', procurement: 'cart', sales: 'trend', production: 'wrench', quality: 'badge', hr: 'team' };

/** Submitted → step → step → Approved, as chips. */
function Route({ steps, start = 'Submitted' }: { steps: string[]; start?: string }) {
  return (
    <div className="o-route" aria-label={steps.length ? `Approved by ${steps.join(', then ')}` : 'No approval'}>
      <span className="o-route-step muted">{start}</span>
      {steps.length ? (
        steps.map((s, i) => (
          <span key={`${s}-${i}`} className="o-route-pair">
            <span className="o-route-arrow" aria-hidden>
              →
            </span>
            <span className="o-route-step on">
              <b>{i + 1}</b> {s}
            </span>
          </span>
        ))
      ) : (
        <span className="o-route-pair">
          <span className="o-route-arrow" aria-hidden>
            →
          </span>
          <span className="o-route-step muted">No approval</span>
        </span>
      )}
      <span className="o-route-arrow" aria-hidden>
        →
      </span>
      <span className="o-route-step done">
        <Icon name="check" size={12} /> Done
      </span>
    </div>
  );
}

function FlowRow({ f, who }: { f: ApprovalFlow; who?: StepWho[] }) {
  return (
    <div className="o-flow">
      <div className="o-flow-head">
        <strong>{f.name}</strong>
        {f.edit && (
          <Link className="o-flow-edit" href={f.edit.href}>
            {f.edit.label} ›
          </Link>
        )}
      </div>
      <FlowDiagram f={f} who={who} />
      {f.note && <p className="faint o-flow-note">{f.note}</p>}
    </div>
  );
}

/** Pick one of several routes (cards), then Save. */
function Chooser<T extends { id: string; name: string; steps: string[] }>({
  title,
  items,
  current,
  detail,
  onSave,
  saved,
}: {
  title: string;
  items: T[];
  current: string;
  detail: (t: T) => string | null;
  onSave: (id: string) => Promise<{ ok: boolean; error?: string }>;
  saved: string;
}) {
  const toast = useToast();
  const router = useRouter();
  const [pick, setPick] = useState(current);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const res = await onSave(pick);
    setBusy(false);
    if (!res.ok) return toast(res.error ?? 'Could not save', 'bad');
    toast(saved);
    router.refresh();
  }
  return (
    <div className="o-chooser">
      <div className="o-row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 13 }}>{title}</strong>
        <div className="o-row" style={{ gap: 6 }}>
          {pick !== current && (
            <Button size="small" onClick={() => setPick(current)}>
              Discard
            </Button>
          )}
          <Button size="small" variant="primary" disabled={busy || pick === current} onClick={save}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
      <div className="o-wf-grid" role="radiogroup" aria-label={title}>
        {items.map((o) => (
          <label key={o.id} className={`o-wf-card ${pick === o.id ? 'on' : ''}`}>
            <input type="radio" name={title} value={o.id} checked={pick === o.id} onChange={() => setPick(o.id)} />
            <div className="o-row" style={{ justifyContent: 'space-between' }}>
              <strong>{o.name}</strong>
              {o.id === current && <span className="o-chip ok">In use</span>}
            </div>
            <Route steps={o.steps} />
            {detail(o) && (
              <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                {detail(o)}
              </p>
            )}
          </label>
        ))}
      </div>
    </div>
  );
}

export function ApprovalsClient({
  portals,
  timesheet,
  hr,
  noSupervisor,
  who,
  people,
}: {
  portals: ApprovalPortal[];
  timesheet: TsChoice;
  hr: HrChoice;
  noSupervisor: number;
  who: Record<string, StepWho[]>;
  people: Approver[];
}) {
  const routes = portals.reduce((n, p) => n + p.flows.length, 0);
  const steps = portals.reduce((n, p) => n + p.flows.filter((f) => f.steps.length).length, 0);
  return (
    <>
      <header className="o-top">
        <strong>Approval workflows</strong>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>Approval workflows</h1>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              Read each row left to right: who starts it, who checks it next, and when it is done. Names are the people doing each step today. Changes apply to new requests; anything already waiting
              keeps its route.
            </p>
          </div>
        </div>

        <div className="o-kpis o-approvals-kpis">
          <div className="o-kpi">
            <div className="v">{portals.length}</div>
            <div className="l">Portals</div>
          </div>
          <div className="o-kpi">
            <div className="v">{routes}</div>
            <div className="l">Approval routes</div>
          </div>
          <div className="o-kpi">
            <div className="v">{steps}</div>
            <div className="l">With an approval step</div>
          </div>
          <div className="o-kpi">
            <div className="v">{noSupervisor}</div>
            <div className="l">People without a supervisor</div>
          </div>
        </div>

        {noSupervisor > 0 && (
          <div className="o-banner info o-row" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <span>
              {noSupervisor} {noSupervisor === 1 ? 'person has' : 'people have'} no supervisor, so a company admin (or HR, for leave) takes their supervisor steps.
            </span>
            <Link className="o-btn small" href="/timesheet/admin/users">
              Set supervisors
            </Link>
          </div>
        )}

        {portals.length === 0 && <EmptyState title="No portals with approvals yet." />}

        {portals.map((p) => (
          <section key={p.id} className="o-panel o-approvals-portal" aria-labelledby={`ap-${p.id}`}>
            <div className="o-panel-head">
              <h2 id={`ap-${p.id}`} className="o-row" style={{ gap: 8 }}>
                <span className="o-approvals-ico" aria-hidden>
                  <Icon name={ICON[p.id] ?? 'grid'} size={16} />
                </span>
                {p.name}
              </h2>
              <span className="faint" style={{ fontSize: 12 }}>
                {p.flows.length} {p.flows.length === 1 ? 'route' : 'routes'}
              </span>
            </div>
            {p.error && <div className="o-banner">{p.error}</div>}
            <div className="o-flows">
              {p.flows.map((f) => (
                <FlowRow key={f.id} f={f} who={who[f.id]} />
              ))}
            </div>
            {p.id === 'timesheet' && timesheet && <SimpleFlowBuilder people={people} current={timesheet.simple} />}
            {p.id === 'timesheet' && timesheet && (
              <Chooser
                title="Or pick a ready-made flow"
                items={timesheet.options}
                current={timesheet.currentId}
                detail={(o) => o.description}
                saved="Timesheet approval saved. It applies to timesheets submitted from now on."
                onSave={(id) => setTimesheetWorkflowAction({ workflowDefinitionId: id })}
              />
            )}
            {p.id === 'hr' && hr && (
              <Chooser
                title="Change who approves leave"
                items={hr.routes}
                current={hr.route}
                detail={(o) => o.detail}
                saved="Leave approval saved. It applies to requests waiting now and new ones."
                onSave={(route) => setLeaveRouteAction({ route })}
              />
            )}
          </section>
        ))}
      </div>
    </>
  );
}
