'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Button, Chip } from '@orbit/ui';
import { shownEmail } from '@orbit/core/no-login';
import type { AccessChoices } from './access';
import { ManyPeople, type SaveManyAction } from './ManyPeople';
import type { PeopleData } from './people';
import { initials } from './PersonEditor';

// One compact row per person: who they are, their company role, the portals they use and the sites
// they are limited to. "Manage" opens the person's page; ticking several opens a bar to change them
// together. Used by the company admin and by Super Admin. Search, filters and pages keep a
// 200-person company easy to check.

type Person = PeopleData['people'][number];
const everyPortal = (p: Person) => p.role === 'company_admin' || p.role === 'management';

const PAGE = 25;
export function PeopleList({ data, choices, people, me, crew, base, saveMany }: { data: PeopleData; choices: AccessChoices; people: Person[]; me: string; crew: boolean; /** Address of a person's page, without their id. */ base: string; saveMany: SaveManyAction }) {
  const roleLabel = (p: Person, x: PeopleData['portals'][number]) => x.roles?.find((r) => r.id === p.portalRole[x.id])?.label ?? null;
  const [q, setQ] = useState('');
  const [role, setRoleFilter] = useState('');
  const [portal, setPortal] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return people.filter(
      (p) =>
        (!t || `${p.name} ${p.email} ${p.title ?? ''}`.toLowerCase().includes(t)) &&
        (!role || p.role === role) &&
        (!portal || (portal === 'none' ? !data.portals.some((x) => p.access[x.id] === 'on') : p.access[portal] === 'on')) &&
        (!status || (status === 'asked' ? data.portals.some((x) => p.access[x.id] === 'requested') : p.status === status)),
    );
  }, [people, q, role, portal, status, data.portals]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = rows.slice(at * PAGE, at * PAGE + PAGE);
  const filter =
    <T,>(set: (v: T) => void) =>
    (v: T) => (set(v), setPage(0));
  const filtered = !!(q || role || portal || status);
  const all = rows.length > 0 && rows.every((p) => picked.includes(p.membershipId));
  const limit = (p: Person) => {
    const c = !everyPortal(p) && p.access.estatedesk === 'on' ? choices.crm?.people[p.membershipId] : undefined;
    const teams = everyPortal(p) ? 0 : (choices.teams ?? []).filter((t) => t.members.includes(p.membershipId)).length;
    return [
      c?.projects && (c.projects.length === 1 ? (choices.crm!.projects.find((x) => x.id === c.projects![0])?.name ?? '1 project') : `${c.projects.length} of ${choices.crm!.projects.length} projects`),
      c?.sites && (c.sites.length ? `Leads from ${c.sites.join(', ')}` : 'No property site leads'),
      teams > 0 ? `On ${teams} project ${teams === 1 ? 'team' : 'teams'}` : !everyPortal(p) && choices.teams?.some((t) => t.members.length) && 'On no project team',
    ].filter((x): x is string => !!x);
  };

  return (
    <>
      <div className="o-pp-tools">
        <input
          className="o-input"
          placeholder={crew ? 'Search crew by name or trade' : 'Search name, email or job title'}
          value={q}
          onChange={(e) => filter(setQ)(e.target.value)}
          aria-label="Search people"
        />
        <select className="o-select" value={role} onChange={(e) => filter(setRoleFilter)(e.target.value)} aria-label="Company role">
          <option value="">All roles</option>
          {Object.entries(data.roleNames).map(([id, l]) => (
            <option key={id} value={id}>
              {l}
            </option>
          ))}
        </select>
        <select className="o-select" value={portal} onChange={(e) => filter(setPortal)(e.target.value)} aria-label="Portal">
          <option value="">Any portal</option>
          {data.portals.map((p) => (
            <option key={p.id} value={p.id}>
              Uses {p.name}
            </option>
          ))}
          <option value="none">No portal yet</option>
        </select>
        <select className="o-select" value={status} onChange={(e) => filter(setStatus)(e.target.value)} aria-label="Status">
          <option value="">Any status</option>
          <option value="active">Active</option>
          {!crew && <option value="pending">Waiting to join</option>}
          <option value="disabled">Blocked</option>
          <option value="asked">Asked for a portal</option>
        </select>
        {filtered && (
          <Button size="small" onClick={() => (setQ(''), setRoleFilter(''), setPortal(''), setStatus(''), setPage(0))}>
            Clear
          </Button>
        )}
        <span className="faint o-pp-count">
          {rows.length} of {people.length}
        </span>
      </div>

      <div className="o-panel flush">
        <div className="o-scroll">
          <table className="o-table o-pp-table pa-people">
            <thead>
              <tr>
                <th className="pa-tick"><input type="checkbox" aria-label="Select everyone in this list" checked={all} onChange={() => setPicked(all ? [] : rows.map((p) => p.membershipId))} /></th>
                <th>Person</th>
                <th>Company role</th>
                <th>Portals</th>
                <th>Projects and sites</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 28 }}>
                    {filtered ? 'Nobody matches. Clear the filters to see everyone.' : crew ? 'No crew without login yet. Supervisors add them from their crew timesheet.' : 'Nobody here yet.'}
                  </td>
                </tr>
              )}
              {shown.map((p) => {
                const limits = limit(p);
                const ticked = picked.includes(p.membershipId);
                const on = data.portals.filter((x) => p.access[x.id] !== 'off');
                return (
                    <tr key={p.membershipId} className={ticked ? 'o-pp-open' : undefined}>
                      <td className="pa-tick">
                        <input type="checkbox" aria-label={`Select ${p.name}`} checked={ticked} onChange={() => setPicked(ticked ? picked.filter((x) => x !== p.membershipId) : [...picked, p.membershipId])} />
                      </td>
                      <td>
                        <div className="o-pp-who">
                          <span className="o-avatar" aria-hidden>
                            {initials(p.name)}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <Link href={`${base}/${p.membershipId}`}><strong>{p.name}</strong></Link>
                            {p.membershipId === me && <span className="faint"> (you)</span>}
                            <div className="faint o-pp-sub">
                              {crew ? (p.title ?? 'Crew') : shownEmail(p.email)}
                              {!crew && p.title ? ` · ${p.title}` : ''}
                            </div>
                          </div>
                          {p.status !== 'active' && <Chip tone={p.status === 'pending' ? 'warn' : 'bad'}>{p.status === 'pending' ? 'Waiting to join' : 'Blocked'}</Chip>}
                        </div>
                      </td>
                      <td className="muted o-pp-role">{data.roleNames[p.role] ?? p.role}</td>
                      <td>
                        <div className="o-pp-chips">
                          {everyPortal(p) ? (
                            <span className="o-pp-chip all">Every portal</span>
                          ) : on.length ? (
                            on.map((x) => (
                              <span key={x.id} className={`o-pp-chip ${p.access[x.id] === 'requested' ? 'asked' : ''}`} title={roleLabel(p, x) ?? undefined}>
                                {x.name}
                                {p.access[x.id] === 'requested' ? ' · asked' : roleLabel(p, x) && x.roles ? ` · ${roleLabel(p, x)}` : ''}
                              </span>
                            ))
                          ) : (
                            <span className="faint" style={{ fontSize: 12 }}>
                              No portal yet
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="o-pp-role">{everyPortal(p) ? <span className="faint">Everything</span> : limits.length ? limits.map((l) => <div key={l}>{l}</div>) : <span className="faint">No limits</span>}</td>
                      <td className="o-pp-act">
                        <Link className="o-btn small" href={`${base}/${p.membershipId}`} aria-label={`Manage ${p.name}`}>
                          Manage
                        </Link>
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
            Page {at + 1} of {pages} · {at * PAGE + 1}–{Math.min(rows.length, at * PAGE + PAGE)} of {rows.length}
          </span>
          <Button size="small" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>
            Next ›
          </Button>
        </div>
      )}
      <ManyPeople ids={picked} data={data} choices={choices} save={saveMany} onClear={() => setPicked([])} />
    </>
  );
}
