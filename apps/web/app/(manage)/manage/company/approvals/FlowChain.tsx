'use client';
import { FREE_VIEWERS } from '@/billing/plans';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Icon, useToast } from '@orbit/ui';
import type { ApprovalSetup } from '@/company-admin/approval-chains';
import { saveLinkedFlowAction } from './actions';
import { AddToRole, type RolePortal } from './AddToRole';

// One approval flow card: its parts (one per portal step), each with its steps and the people in
// each role. "Set flow" turns the editable parts into boxes: each box is a role, in order, + adds a
// box, − removes one. Used on Across portals and on each portal's tab.

export type Linked = ApprovalSetup['linked'][number];
type Part = Linked['parts'][number];
// Same limits as the server (linked-flows.ts): per part, and across the whole journey.
const MAX = 10;
const MAX_TOTAL = 24;

/**
 * Who holds a box's role. Several people (two engineers, five supervisors) are numbered under the
 * box: 6.1, 6.2, 6.3; any one of them approves. `onAdd` (admin) opens the role list to add another.
 */
function Names({ names, n, role, onAdd }: { names: string[]; n?: number; role?: string; onAdd?: () => void }) {
  const add = onAdd && (
    <button type="button" className="o-lk-add" onClick={onAdd}>
      {role ? `+ Add ${names.length ? 'another' : /^[aeiou]/i.test(role) ? 'an' : 'a'} ${role.toLowerCase()}` : `+ Add ${names.length ? 'another' : 'a person'}`}
    </button>
  );
  if (!names.length)
    return (
      <span className="o-lk-names">
        <span className="o-lk-none">{onAdd ? 'Nobody yet: work waits here until you pick someone' : 'Nobody yet'}</span>
        {add}
      </span>
    );
  if (names.length === 1 || n === undefined)
    return (
      <span className="o-lk-names">
        {names.join(', ')}
        {add}
      </span>
    );
  return (
    <span className="o-lk-names">
      <span className="o-lk-subs" title="Any one of them approves">
        {names.map((x, i) => (
          <span key={x + i}>
            <em>
              {n}.{i + 1}
            </em>{' '}
            {x}
          </span>
        ))}
      </span>
      <span className="o-lk-any">Any one of them</span>
      {add}
    </span>
  );
}

function ViewOnly({ part, label, readOnly }: { part: Part; label: string; readOnly?: boolean }) {
  if (!part.viewOnly.length && readOnly) return null;
  if (!part.viewOnly.length)
    return (
      <p className="o-lk-view">
        <Icon name="search" size={12} />
        <span>
          View only: no {label} yet. Add your GM, CEO or owner in <Link href="/manage/company/people">People and portals</Link> as {label}: they see everything and can stop any process with a
          comment. The first {FREE_VIEWERS} are free and use no seat.
        </span>
      </p>
    );
  return (
    <p className="o-lk-view">
      <Icon name="search" size={12} />
      <span>
        View only: {label} ({part.viewOnly.join(', ')}). Sees everything, can stop any process and comment. Does not approve. Up to {FREE_VIEWERS} people in this role (for example GM, CEO or
        owner) are free and use no seat.
      </span>
    </p>
  );
}

/** The role in a step label: "Production engineer (plans the work order)" -> "Production engineer". */
const roleName = (label: string) => label.replace(/\s*\(.*\)$/, '').replace(/ confirms$/, '');

/**
 * One flow as boxes. `readOnly` (Home > Approval flows): no editor and no admin prompts. With
 * `portals`, "+ Add" on a box opens a picker right there (company admins first); else it opens
 * the portal's tab.
 */
export function FlowChain({ l, open, viewOnlyLabel, readOnly, portals }: { l: Linked; open: (portal: string) => void; viewOnlyLabel: string; readOnly?: boolean; portals?: RolePortal[] }) {
  const toast = useToast();
  const [adding, setAdding] = useState<string | null>(null);
  /** "+ Add" on a box: a picker in the box for that role, or the portal's tab when there is none. */
  const addTo = (key: string, portalId: string | null, role: string | null) => {
    if (readOnly || !portalId) return undefined;
    const pt = role ? portals?.find((p) => p.id === portalId) : undefined;
    return pt ? () => setAdding(adding === key ? null : key) : () => open(portalId);
  };
  const picker = (key: string, portalId: string | null, role: string | null, label: string) => {
    const pt = adding === key && role ? portals?.find((p) => p.id === portalId) : undefined;
    return pt && role ? <AddToRole portal={pt} role={role} label={label} autoFocus onDone={() => setAdding(null)} /> : null;
  };
  const start = () => Object.fromEntries(l.parts.flatMap((p) => (p.edit ? [[p.edit.key, [...p.edit.roles]]] : []))) as Record<string, string[]>;
  const [draft, setDraft] = useState<Record<string, string[]> | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = !readOnly && l.parts.some((p) => p.edit);
  const total = draft ? Object.values(draft).reduce((n, r) => n + r.length, 0) : 0;

  async function save() {
    if (!draft) return;
    if (Object.values(draft).some((r) => r.some((x) => !x))) return toast('Choose a role in every box, or remove the empty box', 'bad');
    for (const p of l.parts) {
      const r = p.edit ? draft[p.edit.key] : null;
      if (!r || !p.edit) continue;
      if (p.edit.once && new Set(r).size !== r.length) return toast(`${p.portalName}: each role approves once here`, 'bad');
      if (r.length < p.edit.min) return toast(`${p.portalName} ${p.flow}: keep at least ${p.edit.min} approver`, 'bad');
    }
    setBusy(true);
    const res = await saveLinkedFlowAction(draft);
    setBusy(false);
    if (!res.ok) return toast(res.error ?? 'Could not save', 'bad');
    toast('Flow saved. New requests follow it.');
    setDraft(null);
  }

  let n = 0;
  // Who does the work before the approvals: numbered with the boxes, not edited here.
  const doers = (part: Part) =>
    part.doers.map((s, i) => (
      <li key={`d${i}`} className="o-lk-step doer" title="Does the work">
        <b>{++n}</b>
        <span>
          <span className="o-lk-label">{s.label}</span>
          <Names names={s.names} n={n} role={roleName(s.label)} onAdd={addTo(`${l.id}|${part.flow}|d${i}`, s.roleTab, s.role)} />
          {picker(`${l.id}|${part.flow}|d${i}`, s.roleTab, s.role, roleName(s.label))}
        </span>
        {s.roleTab && !readOnly && (
          <button type="button" className="o-lk-change" onClick={() => open(s.roleTab!)}>
            Change
          </button>
        )}
      </li>
    ));
  return (
    <section className="o-panel o-lk">
      <div className="o-lk-head">
        <h2>{l.name}</h2>
        {editable && !draft && (
          <Button size="small" onClick={() => setDraft(start())}>
            <Icon name="sliders" size={14} /> Set flow
          </Button>
        )}
      </div>
      <ol className="o-lk-flow">
        {l.start && (
          <li className="o-lk-end">
            <Icon name="dot" size={12} /> {l.start}
          </li>
        )}
        {l.parts.map((part) => {
          const e = part.edit;
          const boxes = draft && e ? draft[e.key] : null;
          return (
            <li key={part.portal + part.flow} className="o-lk-part">
              <div className="o-lk-portal">
                <strong>{part.portalName}</strong>
                <span className="faint">{part.flow}</span>
              </div>
              {boxes && e ? (
                <ul className="o-lk-steps">
                  {doers(part)}
                  {part.steps.slice(0, e.fixed).map((s, i) => (
                    <li key={`f${i}`} className="o-lk-step fixed" title="Always first">
                      <b>{++n}</b>
                      <span>
                        <span className="o-lk-label">
                          <Icon name="lock" size={11} /> {s.label}
                        </span>
                        <Names names={s.names} n={n} />
                      </span>
                    </li>
                  ))}
                  {boxes.map((role, i) => {
                    const opt = e.options.find((o) => o.id === role);
                    const set = (next: string[]) => setDraft({ ...draft!, [e.key]: next });
                    return (
                      <li key={i} className={`o-lk-step edit ${role ? '' : 'empty'}`}>
                        <b>{++n}</b>
                        <span>
                          <select
                            className="o-lk-select"
                            value={role}
                            aria-label={`${part.portalName} ${part.flow}: box ${n}`}
                            onChange={(ev) => set(boxes.map((r, j) => (j === i ? ev.target.value : r)))}
                          >
                            <option value="">Choose who…</option>
                            {e.options.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.label} — {o.names.length ? o.names.slice(0, 2).join(', ') + (o.names.length > 2 ? ` +${o.names.length - 2}` : '') : 'nobody yet'}
                              </option>
                            ))}
                          </select>
                          {opt && <Names names={opt.names} n={n} role={opt.label} onAdd={addTo(`${l.id}|${part.flow}|e${i}`, part.portal, opt.id)} />}
                          {opt && picker(`${l.id}|${part.flow}|e${i}`, part.portal, opt.id, opt.label)}
                        </span>
                        {boxes.length > e.min && (
                          <button type="button" className="o-pf-minus" aria-label={`Remove box ${n}`} onClick={() => set(boxes.filter((_, j) => j !== i))}>
                            −
                          </button>
                        )}
                      </li>
                    );
                  })}
                  {total < MAX_TOTAL && boxes.length < MAX && (!e.once || boxes.length < e.options.length) && (
                    <li>
                      <button type="button" className="o-ch-plus" aria-label={`Add a box to ${part.portalName} ${part.flow}`} onClick={() => setDraft({ ...draft!, [e.key]: [...boxes, ''] })}>
                        +
                      </button>
                    </li>
                  )}
                  {boxes.length === 0 && <li className="faint o-lk-off">No approval here: it goes straight on.</li>}
                  {boxes.length > 0 && e.min === 0 && (
                    <li>
                      <button type="button" className="o-lk-change" onClick={() => setDraft({ ...draft!, [e.key]: [] })}>
                        Skip: no approval here
                      </button>
                    </li>
                  )}
                </ul>
              ) : part.off ? (
                <>
                  {part.doers.length > 0 && <ul className="o-lk-steps">{doers(part)}</ul>}
                  <p className="faint o-lk-off">Skipped: {part.off}</p>
                </>
              ) : (
                <ul className="o-lk-steps">
                  {doers(part)}
                  {part.steps.map((s, i) => (
                    <li key={i} className="o-lk-step">
                      <b>{++n}</b>
                      <span>
                        <span className="o-lk-label">{s.label}</span>
                        <Names names={s.names} n={n} role={roleName(s.label)} onAdd={addTo(`${l.id}|${part.flow}|s${i}`, s.roleTab, s.role)} />
                        {picker(`${l.id}|${part.flow}|s${i}`, s.roleTab, s.role, roleName(s.label))}
                      </span>
                      {s.roleTab && (
                        <button type="button" className="o-lk-change" onClick={() => open(s.roleTab!)}>
                          Change
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {draft && !e && <p className="faint o-lk-off">Set in {part.portalName} settings.</p>}
              <ViewOnly part={part} label={viewOnlyLabel} readOnly={readOnly} />
            </li>
          );
        })}
        {l.end && (
          <li className="o-lk-end done">
            <Icon name="check" size={12} /> {l.end}
          </li>
        )}
      </ol>
      {draft && (
        <div className="o-lk-save">
          <span className="faint">
            {total} of {MAX_TOTAL} boxes. Amount limits stay as set in Purchase settings.
          </span>
          <Button size="small" disabled={busy} onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button size="small" variant="primary" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save flow'}
          </Button>
        </div>
      )}
    </section>
  );
}
