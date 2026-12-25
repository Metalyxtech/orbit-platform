'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Chip, ConfirmDialog, EmptyState, Field, Icon } from '@orbit/ui';
import { completeTaskAction, createTaskAction } from '../actions';
import { TASK_KINDS } from '../config';
import type { Agenda } from '../server/tasks';
import { clock, day as longDay, plus, weekday } from './format';
import { useRun } from './useRun';

type Kind = (typeof TASK_KINDS)[number]['value'];
type Opt = { id: string; name: string };

/** Plan a call, a site visit or a to-do. The usual times are one tap. */
export function TaskButton({ leadId, buyers, people, today, primary, start }: { leadId?: string; buyers?: Opt[]; people?: Opt[] | null; today: string; primary?: boolean; start?: Kind }) {
  const { busy, run } = useRun();
  const [open, setOpen] = useState(!!start);
  const [kind, setKind] = useState<Kind>(start ?? 'call');
  const [day, setDay] = useState(plus(today, 1));
  const [time, setTime] = useState('11:00');
  const [title, setTitle] = useState('');
  const [lead, setLead] = useState(leadId ?? '');
  const [owner, setOwner] = useState('');
  const days = [{ d: today, l: 'Today' }, { d: plus(today, 1), l: 'Tomorrow' }, { d: plus(today, 3), l: 'In 3 days' }, { d: plus(today, 7), l: 'Next week' }];
  return (
    <>
      <Button size={primary ? undefined : 'small'} variant={primary ? 'primary' : undefined} onClick={() => setOpen(true)}><Icon name="plus" size={13} /> {primary ? 'Add follow-up' : 'Plan'}</Button>
      <ConfirmDialog open={open} title="What is next?" confirmLabel="Save" confirmDisabled={busy} onCancel={() => setOpen(false)} onConfirm={async () => { if (await run(() => createTaskAction({ leadId: lead, kind, title, day, time, ownerId: owner }), 'Follow-up set')) (setOpen(false), setTitle('')); }}>
        <div className="o-stack">
          <div className="crm-picks" role="group" aria-label="Type">{TASK_KINDS.map((k) => <button key={k.value} type="button" aria-pressed={kind === k.value} onClick={() => setKind(k.value)}>{k.label}</button>)}</div>
          {buyers && <Field label={kind === 'visit' ? 'Buyer' : 'Buyer (optional)'}><select className="o-select" value={lead} onChange={(e) => setLead(e.target.value)}><option value="">{kind === 'visit' ? 'Choose' : 'No buyer'}</option>{buyers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
          <div className="crm-picks" role="group" aria-label="Day">{days.map((x) => <button key={x.l} type="button" aria-pressed={day === x.d} onClick={() => setDay(x.d)}>{x.l}</button>)}</div>
          <div className="crm-form"><Field label="Date"><input className="o-input" type="date" min={today} value={day} onChange={(e) => setDay(e.target.value)} /></Field><Field label="Time"><input className="o-input" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field></div>
          {people && <Field label="For"><select className="o-select" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">The buyer’s executive, or me</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
          <Field label="Note (optional)"><input className="o-input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Send the floor plan" /></Field>
        </div>
      </ConfirmDialog>
    </>
  );
}

export function DoneButton({ id, title }: { id: string; title: string }) {
  const { busy, run } = useRun();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState('');
  return (
    <>
      <Button size="small" onClick={() => setOpen(true)}>Done</Button>
      <ConfirmDialog open={open} title={title} confirmLabel="Mark done" variant="ok" confirmDisabled={busy} onCancel={() => setOpen(false)} onConfirm={async () => { if (await run(() => completeTaskAction({ id, outcome }), 'Done')) setOpen(false); }}>
        <Field label="How did it go? (optional)"><textarea className="o-input" rows={3} value={outcome} maxLength={500} onChange={(e) => setOutcome(e.target.value)} /></Field>
      </ConfirmDialog>
    </>
  );
}

export function AgendaView({ d, tz }: { d: Agenda; tz: string }) {
  const { today } = d;
  const late = d.open.filter((t) => t.late);
  const rest = d.open.filter((t) => !t.late);
  const days = [...new Set(rest.map((t) => t.day))];
  const row = (t: Agenda['open'][number]) => (
    <li key={t.id}>
      <time>{t.late ? longDay(t.day).slice(0, -5) : clock(t.dueAt, tz)}</time>
      <div><strong>{t.leadId ? <Link href={`/estatedesk/leads/view?id=${t.leadId}`}>{t.title}</Link> : t.title}</strong><small>{[t.lead && !t.title.includes(t.lead) ? t.lead : null, d.all ? t.owner : null, t.outcome].filter(Boolean).join(' · ')}</small></div>
      <Chip tone={t.kind === 'visit' ? 'warn' : 'steel'}>{TASK_KINDS.find((k) => k.value === t.kind)?.label}</Chip>
      {t.doneAt ? <Chip tone="ok">Done</Chip> : <div className="o-row">{t.phoneNorm && <a className="o-btn small" href={`tel:+${t.phoneNorm}`}>Call</a>}<DoneButton id={t.id} title={t.title} /></div>}
    </li>
  );
  if (!d.open.length && !d.done.length) return <div className="o-panel"><EmptyState title="Nothing planned">Plan a call or a site visit from a lead, or add one here.</EmptyState></div>;
  return (
    <div className="o-stack">
      {late.length > 0 && <section className="o-panel crm-agenda late"><h2>Overdue <span>{late.length}</span></h2><ul>{late.map(row)}</ul></section>}
      {days.map((x) => <section key={x} className="o-panel crm-agenda"><h2>{x === today ? 'Today' : x === plus(today, 1) ? 'Tomorrow' : weekday(x)} <small>{longDay(x)}</small></h2><ul>{rest.filter((t) => t.day === x).map(row)}</ul></section>)}
      {d.done.length > 0 && <details className="o-panel crm-agenda"><summary>Done in the last 7 days ({d.done.length})</summary><ul>{d.done.map(row)}</ul></details>}
    </div>
  );
}
