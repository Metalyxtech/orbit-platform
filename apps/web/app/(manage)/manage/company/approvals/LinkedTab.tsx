'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Icon, useToast } from '@orbit/ui';
import type { ApprovalSetup } from '@/company-admin/approval-chains';
import { saveLinkedFlowAction } from './actions';

// Across portals: work handed from one portal to the next carries on into that portal's approvals
// (a material request approved in Production goes through Purchase's approvals, then Quality).
// "Set flow" turns the editable parts into boxes: each box is a role, in order, + adds a box.

type Linked = ApprovalSetup['linked'][number];
type Part = Linked['parts'][number];
const MAX = 10;

function Names({ names }: { names: string[] }) {
  if (!names.length) return <span className="o-lk-none">Nobody yet</span>;
  return (
    <span className="o-lk-names">
      {names.slice(0, 3).join(', ')}
      {names.length > 3 ? ` +${names.length - 3}` : ''}
    </span>
  );
}

function ViewOnly({ part }: { part: Part }) {
  if (!part.viewOnly.length) return null;
  return (
    <p className="o-lk-view">
      <Icon name="search" size={12} /> View only: General manager ({part.viewOnly.join(', ')}). Sees every request, can stop one and comment.
    </p>
  );
}

function Chain({ l, open }: { l: Linked; open: (portal: string) => void }) {
  const toast = useToast();
  const router = useRouter();
  const start = () => Object.fromEntries(l.parts.flatMap((p) => (p.edit ? [[p.edit.key, [...p.edit.roles]]] : []))) as Record<string, string[]>;
  const [draft, setDraft] = useState<Record<string, string[]> | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = l.parts.some((p) => p.edit);
  const total = draft ? Object.values(draft).reduce((n, r) => n + r.length, 0) : 0;

  async function save() {
    if (!draft) return;
    if (Object.values(draft).some((r) => r.some((x) => !x))) return toast('Choose a role in every box, or remove the empty box', 'bad');
    for (const [k, r] of Object.entries(draft)) if (k === 'production' && new Set(r).size !== r.length) return toast('Each production role approves once', 'bad');
    setBusy(true);
    const res = await saveLinkedFlowAction(draft);
    setBusy(false);
    if (!res.ok) return toast(res.error ?? 'Could not save', 'bad');
    toast('Flow saved. New requests follow it.');
    setDraft(null);
    router.refresh();
  }

  let n = 0;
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
        <li className="o-lk-end">
          <Icon name="dot" size={12} /> {l.start}
        </li>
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
                  {part.steps.slice(0, e.fixed).map((s, i) => (
                    <li key={`f${i}`} className="o-lk-step fixed" title="Always first">
                      <b>{++n}</b>
                      <span>
                        <span className="o-lk-label">
                          <Icon name="lock" size={11} /> {s.label}
                        </span>
                        <Names names={s.names} />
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
                          {opt && !opt.names.length && (
                            <button type="button" className="o-lk-change" onClick={() => open(part.portal)}>
                              Add a person as {opt.label}
                            </button>
                          )}
                        </span>
                        <button type="button" className="o-pf-minus" aria-label={`Remove box ${n}`} onClick={() => set(boxes.filter((_, j) => j !== i))}>
                          −
                        </button>
                      </li>
                    );
                  })}
                  {total < MAX && (e.key !== 'production' || boxes.length < e.options.length) && (
                    <li>
                      <button type="button" className="o-ch-plus" aria-label={`Add a box to ${part.portalName} ${part.flow}`} onClick={() => setDraft({ ...draft!, [e.key]: [...boxes, ''] })}>
                        +
                      </button>
                    </li>
                  )}
                  {boxes.length === 0 && <li className="faint o-lk-off">No approval here: it goes straight on.</li>}
                </ul>
              ) : part.off ? (
                <p className="faint o-lk-off">Skipped: {part.off}</p>
              ) : (
                <ul className="o-lk-steps">
                  {part.steps.map((s, i) => (
                    <li key={i} className="o-lk-step">
                      <b>{++n}</b>
                      <span>
                        <span className="o-lk-label">{s.label}</span>
                        <Names names={s.names} />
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
              <ViewOnly part={part} />
            </li>
          );
        })}
        <li className="o-lk-end done">
          <Icon name="check" size={12} /> {l.end}
        </li>
      </ol>
      {draft && (
        <div className="o-lk-save">
          <span className="faint">
            {total} of {MAX} boxes. Amount limits stay as set in Purchase settings.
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

export function LinkedTab({ setup, open }: { setup: ApprovalSetup; open: (portal: string) => void }) {
  return (
    <div className="o-rt">
      <p className="muted" style={{ margin: 0 }}>
        When work moves from one portal to the next, it carries on into that portal’s approvals. Press Set flow to choose who approves, box by box. Each box is a role; the people in that role approve.
      </p>
      {setup.linked.map((l) => (
        <Chain key={l.id} l={l} open={open} />
      ))}
    </div>
  );
}
