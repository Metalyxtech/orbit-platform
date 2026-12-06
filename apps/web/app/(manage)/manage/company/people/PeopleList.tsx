'use client';
import { Fragment, useMemo, useState } from 'react';
import { Button, Chip, Icon } from '@orbit/ui';
import { shownEmail } from '@orbit/core/no-login';
import type { PeopleData } from '@/company-admin/people';
import { RemoveMemberButton } from '@/company-admin/RemoveMemberButton';
import { removePersonAction } from '../actions';
import { everyPortal, usePeopleActions, type Person } from './usePeopleActions';

// One compact row per person: who they are, their company role and the portals they use as
// chips. "Manage" opens their portals and roles under the row. Search, filters and pages keep a
// 200-person company easy to check.

const PAGE = 25;
const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

export function PeopleList({ data, people, me, crew, onLocked }: { data: PeopleData; people: Person[]; me: string; crew: boolean; onLocked: (name: string) => void }) {
  const { change, setRole, roleLabel, dialog } = usePeopleActions(data);
  const [q, setQ] = useState('');
  const [role, setRoleFilter] = useState('');
  const [portal, setPortal] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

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
          <table className="o-table o-pp-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Company role</th>
                <th>Portals</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 28 }}>
                    {filtered ? 'Nobody matches. Clear the filters to see everyone.' : crew ? 'No crew without login yet. Supervisors add them from their crew timesheet.' : 'Nobody here yet.'}
                  </td>
                </tr>
              )}
              {shown.map((p) => {
                const isOpen = open === p.membershipId;
                const on = data.portals.filter((x) => p.access[x.id] !== 'off');
                return (
                  <Fragment key={p.membershipId}>
                    <tr className={isOpen ? 'o-pp-open' : undefined}>
                      <td>
                        <div className="o-pp-who">
                          <span className="o-avatar" aria-hidden>
                            {initials(p.name)}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <strong>{p.name}</strong>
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
                      <td className="o-pp-act">
                        <Button size="small" variant={isOpen ? 'primary' : undefined} onClick={() => setOpen(isOpen ? null : p.membershipId)} aria-expanded={isOpen}>
                          {isOpen ? 'Close' : 'Manage'}
                        </Button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="o-pp-detail">
                        <td colSpan={4}>
                          <div className="o-pp-grid">
                            {data.portals.map((x) => {
                              const a = p.access[x.id];
                              return (
                                <div key={x.id} className={`o-pp-card ${a}`}>
                                  <div className="o-row" style={{ justifyContent: 'space-between', gap: 6 }}>
                                    <strong>{x.name}</strong>
                                    <Chip tone={a === 'on' ? 'ok' : a === 'requested' ? 'warn' : 'grey'}>{a === 'on' ? 'On' : a === 'requested' ? 'Asked for' : 'Off'}</Chip>
                                  </div>
                                  {x.roles &&
                                    a !== 'off' &&
                                    (p.role === 'company_admin' ? (
                                      <span className="faint" style={{ fontSize: 12 }}>
                                        Admin
                                      </span>
                                    ) : (
                                      <select className="o-select" value={p.portalRole[x.id] ?? ''} onChange={(e) => setRole(p, x.id, e.target.value)} aria-label={`${x.name} role for ${p.name}`}>
                                        {x.roles
                                          .filter((r) => r.id !== 'admin')
                                          .map((r) => (
                                            <option key={r.id} value={r.id}>
                                              {r.label}
                                            </option>
                                          ))}
                                      </select>
                                    ))}
                                  {everyPortal(p) ? (
                                    <span className="faint" style={{ fontSize: 12 }}>
                                      Always on for this role
                                    </span>
                                  ) : (
                                    p.status !== 'disabled' && (
                                      <Button size="small" variant={a === 'on' ? undefined : 'ok'} onClick={() => change(p, x.id, a === 'on' ? 'remove' : 'grant')}>
                                        {a === 'on' ? 'Remove access' : a === 'requested' ? 'Approve' : 'Give access'}
                                      </Button>
                                    )
                                  )}
                                </div>
                              );
                            })}
                            {data.locked.map((x) => (
                              <button key={x.id} type="button" className="o-pp-card o-locked" onClick={() => onLocked(x.name)}>
                                <strong>
                                  <Icon name="lock" size={12} /> {x.name}
                                </strong>
                                <span className="faint" style={{ fontSize: 12 }}>
                                  Needs a subscription
                                </span>
                              </button>
                            ))}
                          </div>
                          {p.membershipId !== me && (
                            <div className="o-pp-remove">
                              <span className="faint" style={{ fontSize: 12 }}>
                                Leaving the company? Their records stay.
                              </span>
                              <RemoveMemberButton name={p.name} company="this company" remove={(typed) => removePersonAction(p.membershipId, typed)} />
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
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
      {dialog}
    </>
  );
}
