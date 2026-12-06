'use client';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { deleteTeamSetAction, saveTeamSetAction } from '@orbit/core/team-sets-actions';
import { Button, Chip, Icon, useToast } from '@orbit/ui';

// Team sets: groups of people who work together ("Team A, fabrication"). Suggested from who
// reports to whom (Approval workflows box 1 sets each person's boss), saved here, then given to a
// project in one click below. A set flags the approving roles it has nobody for: work of its
// projects would wait for the GM or an admin there.

type Person = { id: string; name: string; email: string; title: string | null; role: string };
type Set = { id: string; name: string; trade: string | null; memberIds: string[] };
type Suggestion = { name: string; trade: string | null; memberIds: string[]; why: string };
type Trade = { id: string; name: string };
/** An approving role and the people who hold it (not admins). */
export type RoleSlot = { portal: string; label: string; holders: string[] };

/** Roles nobody in this group holds, while someone in the company does. */
const gapsOf = (ids: string[], slots: RoleSlot[]) => slots.filter((s) => !s.holders.some((h) => ids.includes(h))).map((s) => `${s.label} (${s.portal})`);

export function TeamSets({ sets, suggestions, people, trades, slots }: { sets: Set[]; suggestions: Suggestion[]; people: Person[]; trades: Trade[]; slots: RoleSlot[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <section className="o-stack" style={{ gap: 10 }}>
      <div className="o-row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>Team sets</h2>
          <p className="muted" style={{ margin: '2px 0 0', fontSize: 12, maxWidth: '80ch' }}>
            Save the teams you work as once, then give a project its team in one click below. Each team can have its own production form (fabrication, rebar…): its work orders start on it. Changing a
            team updates every project that uses it.
          </p>
        </div>
        {!adding && (
          <Button size="small" onClick={() => setAdding(true)}>
            <Icon name="plus" size={14} /> New team
          </Button>
        )}
      </div>
      {adding && <SetEditor people={people} trades={trades} slots={slots} start={{ name: '', trade: null, memberIds: [] }} onDone={() => setAdding(false)} />}
      {suggestions.length > 0 && (
        <div className="o-stack" style={{ gap: 8 }}>
          <span className="faint" style={{ fontSize: 12 }}>
            <Icon name="target" size={12} /> Suggested from who reports to whom. Check the people, pick the form, save.
          </span>
          {suggestions.map((s) => (
            <SetCard key={s.memberIds.join(',')} suggestion={s} people={people} trades={trades} slots={slots} />
          ))}
        </div>
      )}
      {sets.map((s) => (
        <SetCard key={`${s.id}:${s.memberIds.join(',')}:${s.trade}`} set={s} people={people} trades={trades} slots={slots} />
      ))}
      {!sets.length && !suggestions.length && !adding && (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          No teams yet. Press New team, or set who reports to whom in Approval workflows and teams are suggested here.
        </p>
      )}
    </section>
  );
}

function SetCard({ set, suggestion, people, trades, slots }: { set?: Set; suggestion?: Suggestion; people: Person[]; trades: Trade[]; slots: RoleSlot[] }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const s = set ?? suggestion!;
  const gaps = gapsOf(s.memberIds, slots);
  const tradeName = trades.find((t) => t.id === s.trade)?.name;
  if (editing) return <SetEditor people={people} trades={trades} slots={slots} start={{ id: set?.id, name: s.name, trade: s.trade, memberIds: s.memberIds }} onDone={() => setEditing(false)} />;
  return (
    <div className="o-panel o-ts-card" style={{ borderLeft: `3px solid ${set ? 'var(--steel)' : 'var(--line)'}`, borderStyle: set ? undefined : 'dashed' }}>
      <div className="o-row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0 }}>
          <strong>{s.name}</strong>
          {tradeName && (
            <Chip tone="steel">
              <Icon name="wrench" size={11} /> {tradeName}
            </Chip>
          )}
          {!set && <Chip tone="grey">Suggested</Chip>}
          <div className="muted" style={{ fontSize: 12 }}>
            {suggestion ? suggestion.why : `${s.memberIds.length} ${s.memberIds.length === 1 ? 'person' : 'people'}`}
          </div>
        </div>
        <div className="o-row" style={{ gap: 6 }}>
          <Button size="small" variant={set ? undefined : 'primary'} onClick={() => setEditing(true)}>
            {set ? 'Edit' : 'Check and save'}
          </Button>
          {set && (
            <Button
              size="small"
              onClick={async () => {
                if (!confirm(`Remove ${set.name}? Its projects keep their people.`)) return;
                const res = await deleteTeamSetAction({ id: set.id });
                if (!res.ok) return toast(res.error, 'bad');
                toast(`${set.name} removed`);
                router.refresh();
              }}
            >
              Remove
            </Button>
          )}
        </div>
      </div>
      <div className="o-row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
        {s.memberIds.map((id) => {
          const x = byId.get(id);
          return x ? <Chip key={id} tone="grey">{`${x.name}${x.title ? ` · ${x.title}` : ''}`}</Chip> : null;
        })}
      </div>
      {gaps.length > 0 && <Gaps gaps={gaps} />}
    </div>
  );
}

function Gaps({ gaps }: { gaps: string[] }) {
  return (
    <p className="o-ts-gap">
      <Icon name="shield" size={12} /> Nobody here for {gaps.slice(0, 4).join(', ')}
      {gaps.length > 4 ? ` and ${gaps.length - 4} more` : ''}: on this team’s projects that step waits for the GM or an admin. Add the person, or leave it if they cover it.
    </p>
  );
}

function SetEditor({
  people,
  trades,
  slots,
  start,
  onDone,
}: {
  people: Person[];
  trades: Trade[];
  slots: RoleSlot[];
  start: { id?: string; name: string; trade: string | null; memberIds: string[] };
  onDone: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState(start.name);
  const [trade, setTrade] = useState(start.trade ?? '');
  const [ids, setIds] = useState(start.memberIds);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const list = people.filter((x) => `${x.name} ${x.email} ${x.title ?? ''} ${x.role}`.toLowerCase().includes(q.trim().toLowerCase()));
  const gaps = gapsOf(ids, slots);
  async function save() {
    setBusy(true);
    const res = await saveTeamSetAction({ id: start.id ?? null, name, trade: trade || null, memberIds: ids });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast(res.data.projects ? `${name} saved. ${res.data.projects} project${res.data.projects > 1 ? 's' : ''} updated too.` : `${name} saved. Give it to a project below.`);
    onDone();
    router.refresh();
  }
  return (
    <div className="o-panel o-stack" style={{ gap: 8, borderLeft: '3px solid var(--steel)' }}>
      <div className="o-row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="o-field" style={{ flex: 1, minWidth: 200 }}>
          Team name
          <input className="o-input" value={name} maxLength={60} placeholder="e.g. Team A, fabrication" onChange={(e) => setName(e.target.value)} />
        </label>
        {trades.length > 0 && (
          <label className="o-field" style={{ minWidth: 220 }}>
            Production form
            <select className="o-select" value={trade} onChange={(e) => setTrade(e.target.value)}>
              <option value="">Any (chosen on each work order)</option>
              {trades.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <input className="o-input" placeholder="Find people by name, title or role" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find people" />
      <div className="p-covers" style={{ maxHeight: 240, overflowY: 'auto' }}>
        {list.map((x) => {
          const on = ids.includes(x.id);
          return (
            <label key={x.id} className={on ? 'on' : undefined}>
              <input type="checkbox" checked={on} onChange={(e) => setIds(e.target.checked ? [...ids, x.id] : ids.filter((d) => d !== x.id))} />
              {x.name}
              <span className="faint">{x.title ? ` · ${x.title}` : ` · ${x.role}`}</span>
            </label>
          );
        })}
      </div>
      <span className="faint" style={{ fontSize: 12 }}>
        {ids.length} selected. The GM and company admins see every project, so they are not listed.
      </span>
      {gaps.length > 0 && ids.length > 0 && <Gaps gaps={gaps} />}
      <div className="o-row" style={{ gap: 6 }}>
        <Button size="small" variant="primary" disabled={busy || name.trim().length < 2 || !ids.length} onClick={save}>
          Save team
        </Button>
        <Button size="small" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
