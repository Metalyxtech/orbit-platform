'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Chip, Field, SaveBar, useToast } from '@orbit/ui';
import { shownEmail } from '@orbit/core/no-login';
import type { ActionResult } from '@orbit/core/next';
import type { PersonAccess, SaveAccess } from './access';
import { RemoveMemberButton, type RemoveResult } from './RemoveMemberButton';
import { CheckList, SitePicker } from './SitePicker';

// One person: their details, the portals they open and their role in each, and the projects and
// sites they work on. Used by the company admin and by Super Admin. Nothing changes until Save.

const CRM = 'estatedesk';
const usesAll = (role: string) => role === 'company_admin' || role === 'management';
export const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (x: string[] | null) => x && [...x].sort();

interface Props {
  d: PersonAccess;
  self: boolean;
  company: string;
  /** Where the open leads of this person are listed (company admin only). */
  leadsHref?: string;
  save: (input: SaveAccess) => Promise<ActionResult<{ outside: number }>>;
  remove: (typed: string) => Promise<RemoveResult>;
}

export function PersonEditor(p: Props) {
  const [outside, setOutside] = useState(0);
  return (
    <>
      {outside > 0 && (
        <div className="o-banner hivis" role="status">
          <strong>{outside === 1 ? '1 open lead' : `${outside} open leads`}</strong> of {p.d.person.name} {outside === 1 ? 'is' : 'are'} outside their new access, so they no longer see {outside === 1 ? 'it' : 'them'}. Give {outside === 1 ? 'it' : 'them'} to someone else
          {p.leadsHref ? <> under <Link href={p.leadsHref}>Leads</Link></> : ' in the CRM, under Leads'}.
        </div>
      )}
      <Form key={JSON.stringify(p.d)} {...p} onSaved={setOutside} />
    </>
  );
}

function Form({ d, self, company, save, remove, onSaved }: Props & { onSaved: (outside: number) => void }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { person: p, choices } = d;
  const pending = p.status === 'pending';
  const start = {
    details: { name: p.name, title: p.title ?? '', role: p.role, supervisorId: d.supervisorId, status: p.status as 'pending' | 'active' | 'disabled' },
    portals: Object.fromEntries(d.portals.map((x) => [x.id, { on: p.access[x.id] === 'on', role: p.portalRole[x.id] ?? null }])),
    crm: { projects: sorted(choices.crm?.people[p.membershipId]?.projects ?? null), sites: sorted(choices.crm?.people[p.membershipId]?.sites ?? null) },
    teams: sorted((choices.teams ?? []).filter((t) => t.members.includes(p.membershipId)).map((t) => t.key))!,
  };
  const [v, setV] = useState(start);
  const details = (x: Partial<typeof v.details>) => setV({ ...v, details: { ...v.details, ...x } });
  const portal = (id: string, x: Partial<{ on: boolean; role: string | null }>) => setV({ ...v, portals: { ...v.portals, [id]: { ...v.portals[id], ...x } } });
  const everything = usesAll(v.details.role);
  const first = v.details.name.split(' ')[0] || 'They';
  const label = (portalId: string, role: string | null) => d.portals.find((x) => x.id === portalId)?.roles?.find((r) => r.id === role)?.label;
  const projectName = (id: string) => choices.crm?.projects.find((x) => x.id === id)?.name ?? 'a deleted project';

  // What Save will do, in words.
  const changes: string[] = [];
  const changed = (Object.keys(v.details) as (keyof typeof v.details)[]).filter((k) => v.details[k] !== start.details[k]);
  if (changed.includes('name')) changes.push(`Name: ${v.details.name}`);
  if (changed.includes('title')) changes.push(`Job title: ${v.details.title || 'none'}`);
  if (changed.includes('role')) changes.push(`Company role: ${d.roleNames[v.details.role]}`);
  if (changed.includes('supervisorId')) changes.push(`Reports to: ${d.bosses.find((b) => b.id === v.details.supervisorId)?.name ?? 'nobody'}`);
  if (changed.includes('status')) changes.push(v.details.status === 'disabled' ? 'Blocked: they cannot sign in to this company' : 'Active: they can sign in');
  const portals = d.portals.filter((x) => !same(v.portals[x.id], start.portals[x.id]));
  for (const x of portals) {
    const [a, b] = [start.portals[x.id], v.portals[x.id]];
    if (!everything && a.on !== b.on) changes.push(b.on ? `Opens ${x.name}${label(x.id, b.role) ? ` as ${label(x.id, b.role)!.toLowerCase()}` : ''}` : `No longer opens ${x.name}`);
    else if (a.role !== b.role && (b.on || everything)) changes.push(`${x.name}: ${label(x.id, b.role)}`);
  }
  const crmNow = { projects: sorted(v.crm.projects), sites: sorted(v.crm.sites) };
  const crmChanged = !everything && !same(crmNow, start.crm);
  if (crmChanged && !same(crmNow.projects, start.crm.projects)) changes.push(crmNow.projects === null ? 'All CRM projects' : `CRM projects: ${crmNow.projects.map(projectName).join(', ') || 'none'}`);
  if (crmChanged && !same(crmNow.sites, start.crm.sites)) changes.push(crmNow.sites === null ? 'Leads from all property sites' : `Leads from property sites: ${crmNow.sites.join(', ') || 'none'}`);
  const add = everything ? [] : v.teams.filter((k) => !start.teams.includes(k));
  const off = everything ? [] : start.teams.filter((k) => !v.teams.includes(k));
  const team = (k: string) => choices.teams!.find((t) => t.key === k)!;
  for (const k of add) changes.push(`On the team of ${team(k).number} ${team(k).title}${team(k).members.length ? '' : '. It was open to everyone; from now on only its team sees it'}`);
  for (const k of off) changes.push(`Off the team of ${team(k).number} ${team(k).title}`);
  const dirty = changes.length > 0;

  async function submit() {
    setBusy(true);
    const res = await save({
      membershipId: p.membershipId,
      details: Object.fromEntries(changed.map((k) => [k, v.details[k]])),
      // Someone waiting to join gets exactly what is on the page, not everything they asked for.
      portals: Object.fromEntries((pending ? d.portals : portals).map((x) => [x.id, v.portals[x.id]])),
      ...(crmChanged ? { crm: crmNow } : {}),
      ...(add.length || off.length ? { teams: { add, remove: off } } : {}),
    });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    onSaved(res.data.outside);
    toast(`Saved. ${v.details.name} has the new access now.`);
    router.refresh();
  }

  const roles = Object.entries(d.roleNames).filter(([id]) => !d.noLogin || !usesAll(id));
  const crmOn = everything || !!v.portals[CRM]?.on;
  return (
    <div className="o-stack pa" style={{ gap: 16 }}>
      <div className="pa-head">
        <span className="o-avatar" aria-hidden>{initials(p.name)}</span>
        <div>
          <h1>{p.name}{self && <span className="faint"> (you)</span>}</h1>
          <p className="muted">{[shownEmail(p.email), p.title, d.roleNames[p.role]].filter(Boolean).join(' · ')}</p>
        </div>
        <Chip tone={p.status === 'active' ? 'ok' : pending ? 'warn' : 'bad'}>{p.status === 'active' ? 'Active' : pending ? 'Waiting to join' : 'Blocked'}</Chip>
      </div>
      {pending && v.details.status === 'pending' && (
        <div className="o-banner">
          {p.name} asked to join. Choose their portals below, then let them in. <button type="button" className="o-btn small ok" onClick={() => setV({ ...v, details: { ...v.details, status: 'active' }, portals: Object.fromEntries(d.portals.map((x) => [x.id, { ...v.portals[x.id], on: v.portals[x.id].on || p.access[x.id] === 'requested' }])) })}>Let them in</button>
        </div>
      )}
      <div className="pa-cols">
        <div className="o-stack" style={{ gap: 16 }}>
          <section className="o-panel" aria-labelledby="pa-portals">
            <h2 id="pa-portals">Portals</h2>
            <p className="muted">{everything ? `${d.roleNames[v.details.role]} opens every portal the company has.` : `What ${first} can open, and what they do in each.`}</p>
            <ul className="pa-portals">
              {d.portals.map((x) => {
                const now = v.portals[x.id];
                const on = everything || now.on;
                return (
                  <li key={x.id} className={on ? 'on' : undefined}>
                    <label>
                      <input type="checkbox" role="switch" checked={on} disabled={everything || p.status === 'disabled'} onChange={(e) => portal(x.id, { on: e.target.checked })} />
                      <span><strong>{x.name}</strong>{p.access[x.id] === 'requested' && !now.on && <small className="pa-asked">Asked for this</small>}</span>
                    </label>
                    {x.roles && on && (v.details.role === 'company_admin' ? <span className="muted">Admin</span> : (
                      <select className="o-select" aria-label={`Role in ${x.name}`} value={now.role ?? ''} onChange={(e) => portal(x.id, { role: e.target.value })}>
                        {x.roles.filter((r) => r.id !== 'admin').map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                      </select>
                    ))}
                  </li>
                );
              })}
              {d.locked.map((x) => <li key={x.id} className="locked"><span>{x.name}</span><span className="muted">Not in the plan</span></li>)}
            </ul>
          </section>

          {choices.crm && (
            <section className="o-panel" aria-labelledby="pa-crm">
              <h2 id="pa-crm">CRM projects and property sites</h2>
              {everything ? <p className="muted">{d.roleNames[v.details.role]} sees every project and every lead.</p>
                : !crmOn ? <p className="muted">Switch the CRM on above to choose the projects and sites.</p>
                : !choices.crm.ready ? <p className="muted">This switches on after the latest database update.</p>
                : <>
                    <p className="muted">{first} sees only the leads, units, bookings and payments of what you choose here. Sales executives still see only their own leads.</p>
                    {choices.crm.projects.length ? (
                      <SitePicker title="Projects" all="All projects, also new ones" only="Only these projects" none={`${first} sees no project. Tick at least one.`} options={choices.crm.projects.map((x) => ({ id: x.id, name: x.name, note: x.location }))} value={v.crm.projects} onChange={(projects) => setV({ ...v, crm: { ...v.crm, projects } })} />
                    ) : <p className="muted">No projects yet. Add them under CRM, Projects and price list.</p>}
                    {(choices.crm.sites.length > 0 || v.crm.sites) && (
                      <SitePicker title="Property sites" all="Leads from all property sites" only="Only leads from these sites" none={`${first} gets no property site leads. Leads from other places (website, phone, walk-in) still come.`} options={[...new Set([...choices.crm.sites, ...(start.crm.sites ?? [])])].map((n) => ({ id: n, name: n }))} value={v.crm.sites} onChange={(sites) => setV({ ...v, crm: { ...v.crm, sites } })} />
                    )}
                  </>}
            </section>
          )}

          {choices.teams && (
            <section className="o-panel" aria-labelledby="pa-teams">
              <h2 id="pa-teams">Project teams</h2>
              {everything ? <p className="muted">{d.roleNames[v.details.role]} sees every project.</p>
                : !choices.teams.length ? <p className="muted">No projects yet.</p>
                : <>
                    <p className="muted">Tick the projects {first} works on. A project with a team is seen only by its team. One without a team is open to everyone.</p>
                    <CheckList label="Projects" value={v.teams} onChange={(teams) => setV({ ...v, teams })} options={choices.teams.map((t) => ({ id: t.key, name: `${t.number} ${t.title}`, note: t.members.length ? `Team of ${t.members.length}` : v.teams.includes(t.key) ? 'Only its team will see it' : 'Open to everyone' }))} />
                  </>}
            </section>
          )}
        </div>

        <div className="o-stack" style={{ gap: 16 }}>
          <section className="o-panel pa-details" aria-labelledby="pa-details">
            <h2 id="pa-details">Details</h2>
            <Field label="Full name" help={d.canRename ? undefined : 'They sign in with their own account, so only they can change it.'}><input className="o-input" value={v.details.name} disabled={!d.canRename} maxLength={120} onChange={(e) => details({ name: e.target.value })} /></Field>
            <Field label="Sign-in email"><input className="o-input" value={shownEmail(p.email)} disabled /></Field>
            <Field label="Job title"><input className="o-input" value={v.details.title} maxLength={100} placeholder="Example: Sales manager" onChange={(e) => details({ title: e.target.value })} /></Field>
            <Field label="Company role" help={self ? 'Another company admin can change yours.' : everything ? 'Opens every portal and sees every project.' : undefined}>
              <select className="o-select" value={v.details.role} disabled={self} onChange={(e) => details({ role: e.target.value as typeof p.role })}>{roles.map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select>
            </Field>
            <Field label="Reports to">
              <select className="o-select" value={v.details.supervisorId ?? ''} onChange={(e) => details({ supervisorId: e.target.value || null })}>
                <option value="">Nobody</option>
                {v.details.supervisorId && !d.bosses.some((b) => b.id === v.details.supervisorId) && <option value={v.details.supervisorId}>Current supervisor</option>}
                {d.bosses.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.role})</option>)}
              </select>
            </Field>
            <Field label="Status">
              <select className="o-select" value={v.details.status} disabled={self} onChange={(e) => details({ status: e.target.value as typeof v.details.status })}>
                {pending && <option value="pending">Waiting to join</option>}
                <option value="active">Active</option>
                <option value="disabled">Blocked, cannot sign in</option>
              </select>
            </Field>
            <p className="faint">In the company since {new Date(d.joinedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</p>
          </section>
          {!self && (
            <section className="o-panel">
              <h2>Leaving the company?</h2>
              <p className="muted">Their records stay, and they can no longer sign in here.</p>
              <RemoveMemberButton name={p.name} company={company} remove={remove} />
            </section>
          )}
        </div>
      </div>
      <SaveBar dirty={dirty} busy={busy} what={`${p.name}’s access`} onSave={submit} onDiscard={() => setV(start)} impact={<ul className="pa-changes">{changes.map((c) => <li key={c}>{c}</li>)}</ul>} />
    </div>
  );
}
