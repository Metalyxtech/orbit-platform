'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Button, Chip, ConfirmDialog, EmptyState, Field, Icon } from '@orbit/ui';
import { addNoteAction, assignAction, createLeadAction, importLeadsAction, openChatAction, setStageAction, updateLeadAction } from '../actions';
import { INTEREST, LOST_REASONS, OPEN_STAGES, parseCsv, readLeadFields, sourcesIn, stageOf, STAGES, UNIT_LABEL, type LeadFields } from '../config';
import type { LeadDetail, LeadRow } from '../server/leads';
import { ago, date, dateTime } from './format';
import { TaskButton, DoneButton } from './TaskClients';
import { useMarket } from './market';
import { useRun } from './useRun';

type Opt = { id: string; name: string };
const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** Opens a new tab at once and points it at the address later, so pop-up blockers let it through. */
export function openLater() {
  const w = window.open('', '_blank');
  if (w) w.opener = null;
  return (url: string | undefined) => (url ? (w ? (w.location.href = url) : (window.location.href = url)) : w?.close());
}

function LeadFieldsForm({ projects, people, lead }: { projects: Opt[]; people: Opt[] | null; lead?: LeadDetail['lead'] }) {
  const M = useMarket();
  return (
    <div className="crm-form">
      <Field label="Buyer’s name"><input className="o-input" name="name" required minLength={2} maxLength={120} defaultValue={lead?.name} autoComplete="off" /></Field>
      <Field label="Mobile number"><input className="o-input" name="phone" type="tel" inputMode="tel" required maxLength={40} defaultValue={lead?.phone} autoComplete="off" /></Field>
      <Field label="Interested in">
        <select className="o-select" name="projectId" defaultValue={lead?.projectId ?? projects[0]?.id ?? ''}>
          <option value="">Not decided</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      <Field label="Where they came from">
        <select className="o-select" name="source" defaultValue={lead?.source ?? 'Phone'}>
          {[...new Set([...(lead ? [lead.source] : []), ...sourcesIn(M.id)])].map((s) => <option key={s}>{s}</option>)}
        </select>
      </Field>
      <Field label="Looking for"><input className="o-input" name="requirement" maxLength={1000} placeholder="2BHK, high floor" defaultValue={lead?.requirement ?? ''} /></Field>
      <Field label={M.budget.label}><input className="o-input" name="budget" maxLength={40} placeholder={M.budget.hint} defaultValue={lead?.budgetLakh ? M.budget.write(lead.budgetLakh) : ''} /></Field>
      <Field label="Email (optional)"><input className="o-input" name="email" type="email" maxLength={200} defaultValue={lead?.email ?? ''} autoComplete="off" /></Field>
      {people && !lead && (
        <Field label="Give to">
          <select className="o-select" name="ownerId" defaultValue="">
            <option value="">Automatic (next in turn)</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      )}
      {lead && (
        <Field label="Interest">
          <select className="o-select" name="interest" defaultValue={lead.interest}>{INTEREST.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}</select>
        </Field>
      )}
    </div>
  );
}
const readForm = (f: FormData) => ({ name: text(f, 'name'), phone: text(f, 'phone'), projectId: text(f, 'projectId'), source: text(f, 'source'), requirement: text(f, 'requirement'), budget: text(f, 'budget'), email: text(f, 'email'), ownerId: text(f, 'ownerId') });

/** A dialog around a form: Enter saves, the browser checks the required fields. */
export function FormDialog({ open, title, save, busy, onSave, onClose, children }: { open: boolean; title: string; save: string; busy: boolean; onSave: (f: FormData) => void; onClose: () => void; children: React.ReactNode }) {
  const id = `f-${title.replace(/\W/g, '')}`;
  return (
    <ConfirmDialog open={open} title={title} confirmLabel={save} confirmDisabled={busy} onCancel={onClose} onConfirm={() => (document.getElementById(id) as HTMLFormElement | null)?.requestSubmit()}>
      {open && <form id={id} onSubmit={(e: FormEvent<HTMLFormElement>) => (e.preventDefault(), onSave(new FormData(e.currentTarget)))}>{children}<button type="submit" hidden /></form>}
    </ConfirmDialog>
  );
}

export function NewLeadButton({ projects, people, start = false }: { projects: Opt[]; people: Opt[] | null; start?: boolean }) {
  const { busy, run, router } = useRun();
  const [open, setOpen] = useState(start);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}><Icon name="plus" size={14} /> Add lead</Button>
      <FormDialog open={open} title="Add a lead" save="Add lead" busy={busy} onClose={() => setOpen(false)} onSave={async (f) => {
        const r = await run(() => createLeadAction(readForm(f)), 'Lead added');
        if (r) (setOpen(false), router.push(`/estatedesk/leads/view?id=${r.id}`));
      }}>
        <LeadFieldsForm projects={projects} people={people} />
      </FormDialog>
    </>
  );
}

export function ImportButton({ people }: { people: Opt[] }) {
  const { busy, run, toast } = useRun();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<LeadFields[]>([]);
  const [owner, setOwner] = useState('');
  async function read(file: File | undefined) {
    setRows([]);
    if (!file) return;
    const [head, ...body] = parseCsv(await file.text());
    const list = body.map((r) => readLeadFields(Object.fromEntries((head ?? []).map((h, i) => [h, r[i] ?? '']))));
    if (!list.some((r) => r.phone)) return toast('No phone column found. The first row needs headings such as Name and Phone.', 'bad');
    setRows(list);
  }
  return (
    <>
      <Button onClick={() => setOpen(true)}>Import file</Button>
      <ConfirmDialog open={open} wide title="Import leads from Excel" confirmLabel={rows.length ? `Import ${rows.length} leads` : 'Import'} confirmDisabled={busy || !rows.length} onCancel={() => (setOpen(false), setRows([]))} onConfirm={async () => {
        const r = await run(() => importLeadsAction({ rows, ownerId: owner || null }));
        if (r) (toast(`${r.added} added, ${r.known} already in the CRM or repeated, ${r.invalid} without a valid number`), setOpen(false), setRows([]));
      }}>
        <p className="muted">In Excel or Google Sheets choose Save as, then CSV. Keep a heading row: Name, Phone, Email, Source, Project, Requirement, Budget. Only Phone is a must.</p>
        <div className="crm-form">
          <Field label="CSV file"><input className="o-input" type="file" accept=".csv,text/csv" onChange={(e) => void read(e.target.files?.[0])} /></Field>
          <Field label="Give to"><select className="o-select" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Share equally in the sales team</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        </div>
        {rows.length > 0 && (
          <div className="o-scroll"><table className="o-table"><thead><tr><th>Name</th><th>Phone</th><th>Source</th><th>Project</th></tr></thead>
            <tbody>{rows.slice(0, 5).map((r, i) => <tr key={i}><td>{r.name || '–'}</td><td>{r.phone || '–'}</td><td>{r.source || '–'}</td><td>{r.project || '–'}</td></tr>)}</tbody></table>
            {rows.length > 5 && <p className="faint">and {rows.length - 5} more</p>}</div>
        )}
      </ConfirmDialog>
    </>
  );
}

export function LeadTable({ rows, people, tz }: { rows: LeadRow[]; people: Opt[] | null; tz: string }) {
  const { short } = useMarket();
  const { busy, run, router } = useRun();
  const [picked, setPicked] = useState<string[]>([]);
  const [owner, setOwner] = useState('');
  if (!rows.length) return <div className="o-panel"><EmptyState title="No leads here">Add one, or clear the filters.</EmptyState></div>;
  return (
    <>
      {people && picked.length > 0 && (
        <div className="o-panel crm-bulk">
          <strong>{picked.length} selected</strong>
          <select className="o-select" aria-label="Give the selected leads to" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Give to…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <Button variant="primary" disabled={!owner || busy} onClick={async () => { if (await run(() => assignAction({ ids: picked, ownerId: owner }), 'Leads given')) (setPicked([]), setOwner('')); }}>Give</Button>
          <Button onClick={() => setPicked([])}>Clear</Button>
        </div>
      )}
      <div className="o-panel flush"><div className="o-scroll">
        <table className="o-table crm-leads">
          <thead><tr>{people && <th style={{ width: 36 }}><input type="checkbox" aria-label="Select all" checked={picked.length === rows.length} onChange={(e) => setPicked(e.target.checked ? rows.map((r) => r.id) : [])} /></th>}<th>Buyer</th><th>Stage</th><th>Looking for</th><th>Source</th><th>Next follow-up</th><th>With</th><th>Came in</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const s = stageOf(r.stage);
              const late = r.nextAt && new Date(r.nextAt).getTime() < Date.now();
              return (
                <tr key={r.id} className="clickable" onClick={() => router.push(`/estatedesk/leads/view?id=${r.id}`)}>
                  {people && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.name}`} checked={picked.includes(r.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((x) => x !== r.id))} /></td>}
                  <td><Link href={`/estatedesk/leads/view?id=${r.id}`} onClick={(e) => e.stopPropagation()}><strong>{r.name}</strong></Link><div className="sub">{r.phone}</div></td>
                  <td><Chip tone={s.tone}>{s.label}</Chip>{r.interest === 'hot' && r.stage !== 'booked' && r.stage !== 'lost' && <span className="crm-hot">Hot</span>}</td>
                  <td>{r.requirement ?? '–'}<div className="sub">{[r.project, r.budgetLakh ? short(r.budgetLakh * 1e5) : null].filter(Boolean).join(' · ')}</div></td>
                  <td>{r.source}</td>
                  <td suppressHydrationWarning className={late ? 'crm-late' : undefined}>{r.nextAt ? dateTime(r.nextAt, tz) : <span className="faint">{OPEN_STAGES.includes(r.stage) ? 'Not set' : '–'}</span>}</td>
                  <td>{r.owner ?? <span className="crm-late">Nobody</span>}</td>
                  <td className="nw" suppressHydrationWarning>{ago(r.createdAt)} ago</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div></div>
    </>
  );
}

/** Asks why, then marks a lead lost. */
function LostDialog({ id, onDone }: { id: string | null; onDone: (ok: boolean) => void }) {
  const { busy, run } = useRun();
  const [reason, setReason] = useState('');
  return (
    <ConfirmDialog open={!!id} title="Why was this lead lost?" confirmLabel="Mark lost" variant="danger" confirmDisabled={!reason || busy} onCancel={() => onDone(false)} onConfirm={async () => onDone(!!(await run(() => setStageAction({ id: id!, stage: 'lost', reason }), 'Marked lost')))}>
      <Field label="Reason"><select className="o-select" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Choose</option>{LOST_REASONS.map((r) => <option key={r}>{r}</option>)}</select></Field>
    </ConfirmDialog>
  );
}

export function LeadBoard({ columns }: { columns: { id: string; label: string; total: number; rows: LeadRow[] }[] }) {
  const { short } = useMarket();
  const { run } = useRun();
  const [over, setOver] = useState<string | null>(null);
  return (
    <div className="crm-board">
      {columns.map((c) => (
        <section key={c.id} className={over === c.id ? 'over' : undefined} aria-label={c.label}
          onDragOver={(e) => { if (c.id !== 'booked') (e.preventDefault(), setOver(c.id)); }} onDragLeave={() => setOver(null)}
          onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/plain'); if (id && !c.rows.some((r) => r.id === id)) void run(() => setStageAction({ id, stage: c.id }), `Moved to ${c.label}`); }}>
          <h2>{c.label} <span>{c.total}</span></h2>
          {c.rows.map((r) => (
            <Link key={r.id} href={`/estatedesk/leads/view?id=${r.id}`} draggable={c.id !== 'booked'} onDragStart={(e) => e.dataTransfer.setData('text/plain', r.id)}>
              <strong>{r.name}</strong>
              <span>{r.requirement ?? r.project ?? r.source}</span>
              <small>{r.owner ?? 'Nobody'}{r.budgetLakh ? ` · ${short(r.budgetLakh * 1e5)}` : ''}{r.interest === 'hot' && c.id !== 'booked' && <em className="crm-hot">Hot</em>}</small>
            </Link>
          ))}
          {c.total > c.rows.length && <Link className="crm-more" href={`/estatedesk/leads?stage=${c.id}`}>See all {c.total}</Link>}
          {!c.rows.length && <p className="faint">Nobody here</p>}
        </section>
      ))}
    </div>
  );
}

const KIND: Record<string, string> = { note: 'Note', call: 'Call', whatsapp: 'WhatsApp', visit: 'Site visit', meeting: 'Meeting', unit: 'Unit', money: 'Payment', stage: 'Stage', task: 'To-do', system: 'CRM' };

export function LeadView({ d, projects, people, templates, tz, today }: { d: LeadDetail; projects: Opt[]; people: Opt[] | null; templates: Opt[]; tz: string; today: string }) {
  const { short } = useMarket();
  const { busy, run } = useRun();
  const { lead } = d;
  const [edit, setEdit] = useState(false);
  const [lost, setLost] = useState(false);
  const [note, setNote] = useState('');
  const [tpl, setTpl] = useState((templates.find((t) => t.name === (lead.stage === 'visit' || lead.stage === 'negotiation' ? 'After the visit' : 'First reply')) ?? templates[0])?.id ?? '');
  const step = OPEN_STAGES.indexOf(lead.stage);
  const say = async (kind: 'note' | 'call') => { if (await run(() => addNoteAction({ id: lead.id, kind, text: note }), kind === 'call' ? 'Call saved' : 'Note saved')) setNote(''); };
  async function chat() {
    const go = openLater();
    go((await run(() => openChatAction({ leadId: lead.id, templateId: tpl || null })))?.url);
  }
  return (
    <div className="crm-lead">
      <div className="o-stack">
        <section className="o-panel">
          <div className="crm-who">
            <div><h2>{lead.name}</h2><p>{lead.phone}{lead.email ? ` · ${lead.email}` : ''}</p></div>
            <div className="o-row crm-wrap">
              <a className="o-btn primary" href={`tel:+${lead.phoneNorm}`}>Call</a>
              <Button onClick={() => setEdit(true)}>Edit</Button>
            </div>
          </div>
          {lead.stage === 'lost' ? (
            <div className="o-banner"><strong>Lost: {lead.lostReason}.</strong> <button className="crm-link" disabled={busy} onClick={() => void run(() => setStageAction({ id: lead.id, stage: 'contacted' }), 'Lead is open again')}>Open it again</button></div>
          ) : (
            <div className="crm-steps" role="group" aria-label="Stage">
              {STAGES.filter((s) => s.id !== 'lost').map((s, i) => (
                <button key={s.id} type="button" aria-pressed={lead.stage === s.id} className={i <= step || lead.stage === 'booked' ? 'done' : undefined} disabled={busy || lead.stage === 'booked' || s.id === 'booked'} title={s.id === 'booked' ? 'Becomes Booked when a manager books a unit' : undefined} onClick={() => void run(() => setStageAction({ id: lead.id, stage: s.id }), `Moved to ${s.label}`)}>{s.label}</button>
              ))}
            </div>
          )}
          <dl className="crm-facts">
            <div><dt>Looking for</dt><dd>{lead.requirement ?? '–'}</dd></div><div><dt>Project</dt><dd>{lead.project ?? 'Not decided'}</dd></div><div><dt>Budget</dt><dd>{lead.budgetLakh ? short(lead.budgetLakh * 1e5) : '–'}</dd></div>
            <div><dt>Interest</dt><dd>{INTEREST.find((i) => i.value === lead.interest)?.label}</dd></div><div><dt>Source</dt><dd>{lead.source}</dd></div>
            <div><dt>With</dt><dd>{people ? <select className="o-select" aria-label="With" value={lead.ownerId ?? ''} disabled={busy} onChange={(e) => e.target.value && void run(() => assignAction({ ids: [lead.id], ownerId: e.target.value }), 'Lead given')}><option value="">Nobody</option>{lead.ownerId && !people.some((p) => p.id === lead.ownerId) && <option value={lead.ownerId}>{lead.owner}</option>}{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select> : (lead.owner ?? 'Nobody')}</dd></div>
          </dl>
        </section>

        <section className="o-panel">
          <div className="o-panel-head"><h2>History</h2></div>
          <div className="crm-note">
            <textarea className="o-input" rows={2} aria-label="Write a note" placeholder="What did the buyer say?" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
            <div className="o-row crm-wrap"><Button variant="primary" disabled={busy || !note.trim()} onClick={() => void say('call')}>Save as call</Button><Button disabled={busy || !note.trim()} onClick={() => void say('note')}>Save as note</Button></div>
          </div>
          <ol className="crm-log">
            {d.activities.map((a) => <li key={a.id} className={a.kind}><div><strong>{KIND[a.kind] ?? a.kind}</strong> {a.text}</div><small>{a.by}, {dateTime(a.at, tz)}</small></li>)}
          </ol>
        </section>
      </div>

      <div className="o-stack">
        <section className="o-panel">
          <div className="o-panel-head"><h2>Next step</h2>{lead.stage !== 'lost' && <TaskButton leadId={lead.id} today={today} />}</div>
          {d.tasks.filter((t) => !t.doneAt).map((t) => <div key={t.id} className="crm-task"><div><strong>{t.title}</strong><small suppressHydrationWarning className={new Date(t.dueAt).getTime() < Date.now() ? 'crm-late' : undefined}>{dateTime(t.dueAt, tz)}</small></div><DoneButton id={t.id} title={t.title} /></div>)}
          {!d.tasks.some((t) => !t.doneAt) && <p className="muted">Nothing planned. Set a call or a site visit so this buyer is not forgotten.</p>}
        </section>
        <section className="o-panel">
          <div className="o-panel-head"><h2>WhatsApp</h2><Link href={`/estatedesk/whatsapp?lead=${lead.id}`}>Messages</Link></div>
          <Field label="Start with"><select className="o-select" value={tpl} onChange={(e) => setTpl(e.target.value)}>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}<option value="">An empty message</option></select></Field>
          <Button block className="crm-wa" disabled={busy} onClick={() => void chat()}>Open in WhatsApp</Button>
        </section>
        <section className="o-panel">
          <div className="o-panel-head"><h2>Units</h2>{lead.stage !== 'lost' && <Link href={`/estatedesk/units?lead=${lead.id}${lead.projectId ? `&project=${lead.projectId}` : ''}`}>Choose a unit</Link>}</div>
          {d.bookings.map((b) => <div key={b.id} className="crm-task"><div><strong>{b.unitNo}</strong><small>{b.number}{b.status === 'cancelled' ? ', cancelled' : ''}</small></div><Link className="o-btn small" href={`/estatedesk/bookings/view?id=${b.id}`}>Open booking</Link></div>)}
          {d.units.map((u) => <div key={u.id} className="crm-task"><div><strong>{u.unitNo}, {u.type}</strong><small>{UNIT_LABEL.held} until {u.holdUntil ? dateTime(u.holdUntil, tz) : 'released'}</small></div><Link className="o-btn small" href={`/estatedesk/units?project=${u.projectId}&unit=${u.id}&lead=${lead.id}`}>Open</Link></div>)}
          {d.discounts.map((x) => <p key={x.id} className="crm-line">{x.pct}% discount on {x.unitNo} <Chip tone={x.status === 'approved' ? 'ok' : x.status === 'rejected' ? 'bad' : 'warn'}>{x.status === 'rejected' ? 'Not approved' : x.status === 'approved' ? 'Approved' : 'Waiting'}</Chip></p>)}
          {!d.bookings.length && !d.units.length && <p className="muted">No unit yet.</p>}
        </section>
        {OPEN_STAGES.includes(lead.stage) && <button className="crm-link bad" onClick={() => setLost(true)}>Mark this lead as lost</button>}
        <p className="faint">Came in {date(lead.createdAt, tz)}</p>
      </div>

      <FormDialog open={edit} title="Edit lead" save="Save" busy={busy} onClose={() => setEdit(false)} onSave={async (f) => { if (await run(() => updateLeadAction({ ...readForm(f), id: lead.id, interest: text(f, 'interest') }), 'Saved')) setEdit(false); }}><LeadFieldsForm projects={projects} people={people} lead={lead} /></FormDialog>
      <LostDialog id={lost ? lead.id : null} onDone={() => setLost(false)} />
    </div>
  );
}
