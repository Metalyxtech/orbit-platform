'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Button, Icon, useToast } from '@orbit/ui';
import type { ApprovalSetup } from '@/company-admin/approval-chains';
import { saveApprovalChainsAction, setLeaveRouteAction } from './actions';

// Timesheet and leave: one row per person. Their approvers sit next to them in order:
//   Person → [1 approver ▾] → [2 approver ▾] → [+]
// Approver 1 is their boss: teams, crew and leave follow it. Tick many rows to set them at once.

const PAGE = 25;
const MAX = 4;
const GROUPS: { label: string; role: string }[] = [
  { label: 'Supervisors', role: 'supervisor' },
  { label: 'Engineers and project managers', role: 'project_manager' },
  { label: 'Managers', role: 'management' },
  { label: 'Company admins', role: 'company_admin' },
];

/** `crew`: the crew members without a login (their supervisor enters the hours); otherwise everyone else. */
export function ChainsTab({ setup, crew = false }: { setup: ApprovalSetup; crew?: boolean }) {
  const toast = useToast();
  const router = useRouter();
  const [edits, setEdits] = useState<Record<string, string[]>>({});
  const [q, setQ] = useState('');
  const [show, setShow] = useState('');
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState('');
  const [busy, setBusy] = useState(false);
  const [route, setRoute] = useState(setup.leave?.route ?? '');
  // Fresh data from the server replaces what was being edited (after Save, or a refresh).
  useEffect(() => setEdits({}), [setup]);

  const chainOf = (id: string) => edits[id] ?? setup.chains[id] ?? [];
  const name = (id: string) => setup.approvers.find((a) => a.id === id)?.name ?? setup.people.find((p) => p.id === id)?.name ?? 'Someone';
  const label = (t: string) =>
    t === 'sup'
      ? 'Their supervisor (not set)'
      : t === 'pm'
        ? 'Project manager of the job'
        : t === 'role:management'
          ? 'Any manager'
          : t === 'role:company_admin'
            ? 'Any company admin'
            : t.startsWith('person:')
              ? name(t.slice(7))
              : t;

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return setup.people.filter((p) => {
      if (p.crew !== crew) return false;
      if (t && !`${p.name} ${p.title ?? ''}`.toLowerCase().includes(t)) return false;
      const c = edits[p.id] ?? setup.chains[p.id] ?? [];
      if (show === 'none') return !c.length || c[0] === 'sup';
      if (show === 'crew') return p.crew;
      if (show) return p.role === show;
      return true;
    });
  }, [setup, q, show, edits, crew]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = rows.slice(at * PAGE, at * PAGE + PAGE);
  const changed = Object.keys(edits).filter((id) => JSON.stringify(edits[id]) !== JSON.stringify(setup.chains[id] ?? []));

  const set = (id: string, chain: string[]) => setEdits((e) => ({ ...e, [id]: chain }));
  const options = (self: string) => (
    <>
      <option value="">Choose who approves…</option>
      {GROUPS.map((g) => {
        const list = setup.approvers.filter((a) => a.role === g.role && a.id !== self);
        return list.length ? (
          <optgroup key={g.role} label={g.label}>
            {list.map((a) => (
              <option key={a.id} value={`person:${a.id}`}>
                {a.name}
                {a.title ? ` · ${a.title}` : ''}
              </option>
            ))}
          </optgroup>
        ) : null;
      })}
      <optgroup label="By rule">
        <option value="pm">Project manager of the job</option>
        <option value="role:management">Any manager</option>
        <option value="role:company_admin">Any company admin</option>
      </optgroup>
    </>
  );

  function applyBulk(mode: 'first' | 'add') {
    if (!bulk) return toast('Choose who approves first', 'bad');
    setEdits((e) => {
      const next = { ...e };
      for (const id of picked) {
        if (bulk === `person:${id}`) continue;
        const c = [...(next[id] ?? setup.chains[id] ?? [])];
        if (mode === 'first') c[0] = bulk;
        else if (c.length < MAX && !c.includes(bulk)) c.push(bulk);
        next[id] = c;
      }
      return next;
    });
    toast(`Set for ${picked.size} ${picked.size === 1 ? 'person' : 'people'}. Press Save to keep it.`);
  }

  async function save() {
    for (const id of changed) if (edits[id].some((t) => !t)) return toast(`Choose who approves for ${name(id)}, or remove the empty box`, 'bad');
    for (const id of changed) if (new Set(edits[id]).size !== edits[id].length) return toast(`${name(id)} has the same approver twice. Remove one.`, 'bad');
    setBusy(true);
    const all = Object.fromEntries(setup.people.map((p) => [p.id, chainOf(p.id)]));
    const res = await saveApprovalChainsAction({ chains: all });
    setBusy(false);
    if (!res.ok) return toast(res.error ?? 'Could not save', 'bad');
    toast('Saved. New timesheets go to these approvers. Bosses are updated for teams and leave.');
    setPicked(new Set());
    router.refresh();
  }

  async function saveRoute(v: string) {
    setRoute(v);
    const res = await setLeaveRouteAction({ route: v });
    if (!res.ok) return toast(res.error ?? 'Could not save', 'bad');
    toast('Leave approval saved.');
    router.refresh();
  }

  const all = shown.length > 0 && shown.every((p) => picked.has(p.id));
  return (
    <div className="o-ch">
      <div className="o-ch-help">
        <span>
          <b>1</b> Find the person
        </span>
        <span>
          <b>2</b>{' '}
          {crew
            ? 'Box 1 is their crew supervisor: they enter the hours, and that counts as the first check. Add boxes for who approves after them.'
            : 'Choose who approves next to them. Box 1 is their boss.'}
        </span>
        <span>
          <b>3</b> <b className="plus">+</b> adds another approver, <b className="minus">−</b> removes one. Then Save.
        </span>
      </div>

      {setup.leave && !crew && (
        <label className="o-ch-leave">
          <span>
            <Icon name="calendar" size={14} /> Leave requests go to
          </span>
          <select className="o-select" value={route} onChange={(e) => void saveRoute(e.target.value)} aria-label="Who approves leave">
            {setup.leave.routes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <span className="faint">“Supervisor” means approver 1 below.</span>
        </label>
      )}
      {setup.conditional && (
        <p className="o-banner info" style={{ margin: 0 }}>
          Your current timesheet flow has a step only for overtime. Once you save here, every approver below checks every week.
        </p>
      )}

      <div className="o-pp-tools">
        <input className="o-input" placeholder="Search a name or job title" value={q} onChange={(e) => (setQ(e.target.value), setPage(0))} aria-label="Search people" />
        <select className="o-select" value={show} onChange={(e) => (setShow(e.target.value), setPage(0))} aria-label="Show">
          <option value="">Everyone</option>
          <option value="none">{crew ? 'No crew supervisor yet' : 'No boss set yet'}</option>
          {!crew && <option value="employee">Workers</option>}
          {!crew && (
            <>
              <option value="supervisor">Supervisors</option>
              <option value="project_manager">Engineers and project managers</option>
              <option value="management">Managers</option>
            </>
          )}
        </select>
        <span className="faint o-pp-count">
          {rows.length} {rows.length === 1 ? 'person' : 'people'}
        </span>
      </div>

      {picked.size > 0 && (
        <div className="o-ch-bulk" role="region" aria-label="Set for selected people">
          <strong>{picked.size} selected</strong>
          <select className="o-select" value={bulk} onChange={(e) => setBulk(e.target.value)} aria-label="Approver for selected people">
            {options('')}
          </select>
          <Button size="small" onClick={() => applyBulk('first')}>
            Make their boss (box 1)
          </Button>
          <Button size="small" onClick={() => applyBulk('add')}>
            Add as next approver
          </Button>
          <Button size="small" onClick={() => setPicked(new Set())}>
            Clear
          </Button>
        </div>
      )}

      <div className="o-panel flush">
        <div className="o-scroll">
          <table className="o-table o-ch-table">
            <thead>
              <tr>
                <th style={{ width: 32 }}>
                  <input
                    type="checkbox"
                    checked={all}
                    aria-label="Select everyone on this page"
                    onChange={(e) =>
                      setPicked((s) => {
                        const n = new Set(s);
                        for (const p of shown) e.target.checked ? n.add(p.id) : n.delete(p.id);
                        return n;
                      })
                    }
                  />
                </th>
                <th>Person</th>
                <th>{crew ? 'Crew supervisor, then approvers (in order)' : 'Approved by (in order)'}</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr>
                  <td colSpan={3} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                    Nobody matches.
                  </td>
                </tr>
              )}
              {shown.map((p) => {
                const c = chainOf(p.id);
                const dirty = changed.includes(p.id);
                return (
                  <tr key={p.id} className={dirty ? 'o-ch-dirty' : undefined}>
                    <td>
                      <input
                        type="checkbox"
                        checked={picked.has(p.id)}
                        aria-label={`Select ${p.name}`}
                        onChange={(e) =>
                          setPicked((s) => {
                            const n = new Set(s);
                            e.target.checked ? n.add(p.id) : n.delete(p.id);
                            return n;
                          })
                        }
                      />
                    </td>
                    <td className="o-ch-who">
                      <strong>{p.name}</strong>
                      <span className="faint">
                        {p.crew ? 'Crew · ' : ''}
                        {setup.roleNames[p.role] ?? p.role}
                        {p.title ? ` · ${p.title}` : ''}
                      </span>
                    </td>
                    <td>
                      <div className="o-ch-chain">
                        {c.map((t, i) => (
                          <span key={i} className="o-ch-pair">
                            <Icon name="right" size={14} />
                            <span className={`o-ch-box ${t === 'sup' ? 'empty' : ''}`}>
                              <b>{i + 1}</b>
                              <select
                                value={t === 'sup' ? '' : t}
                                onChange={(e) =>
                                  set(
                                    p.id,
                                    c.map((x, j) => (j === i ? e.target.value : x)),
                                  )
                                }
                                aria-label={`${p.name}: approver ${i + 1}`}
                                title={label(t)}
                              >
                                {options(p.id)}
                              </select>
                              <button
                                type="button"
                                className="o-pf-minus"
                                aria-label={`Remove approver ${i + 1} for ${p.name}`}
                                onClick={() =>
                                  set(
                                    p.id,
                                    c.filter((_, j) => j !== i),
                                  )
                                }
                              >
                                −
                              </button>
                            </span>
                          </span>
                        ))}
                        {c.length < MAX && (
                          <button type="button" className="o-ch-plus" aria-label={`Add an approver for ${p.name}`} onClick={() => set(p.id, [...c, ''])}>
                            +
                          </button>
                        )}
                        {c.length === 0 && (
                          <span className="faint" style={{ fontSize: 12 }}>
                            {crew ? 'No crew supervisor yet: choose one so their hours can be entered' : 'Their boss approves (a company admin if no boss is set)'}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {pages > 1 && (
        <div className="o-pp-pages" role="navigation" aria-label="Pages">
          <Button size="small" disabled={at === 0} onClick={() => setPage(at - 1)}>
            ‹ Previous
          </Button>
          <span className="faint">
            Page {at + 1} of {pages}
          </span>
          <Button size="small" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>
            Next ›
          </Button>
        </div>
      )}

      {changed.length > 0 && (
        <div className="o-ch-save" role="region" aria-label="Unsaved changes">
          <span>
            <strong>{changed.length}</strong> {changed.length === 1 ? 'person changed' : 'people changed'}
          </span>
          <Button size="small" onClick={() => setEdits({})} disabled={busy}>
            Discard
          </Button>
          <Button size="small" variant="primary" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save approvers'}
          </Button>
        </div>
      )}
    </div>
  );
}
