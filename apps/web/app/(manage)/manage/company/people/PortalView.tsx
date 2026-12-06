'use client';
import { useMemo, useState } from 'react';
import { Button, Icon } from '@orbit/ui';
import { shownEmail } from '@orbit/core/no-login';
import type { PeopleData } from '@/company-admin/people';
import { isNoLogin } from '@orbit/core/no-login';
import type { FlowEditors } from '@/company-admin/approvals';
import { PortalFlow } from './PortalFlow';
import { everyPortal, TS_ROLES, usePeopleActions, type TsRole } from './usePeopleActions';

// One portal at a time: who uses it, what they do there, who asked for it, and a search to give
// it to someone else. Answers "who is in Purchase?" without scanning every column.

const PAGE = 25;

export function PortalView({ data, flows, onLocked }: { data: PeopleData; flows: FlowEditors | null; onLocked: (name: string) => void }) {
  const { change, setRole, setTimesheetRole, roleLabel, dialog } = usePeopleActions(data);
  const [id, setId] = useState(data.portals[0]?.id ?? '');
  const [q, setQ] = useState('');
  const [add, setAdd] = useState('');
  const [page, setPage] = useState(0);
  const [roleF, setRoleF] = useState('');
  const portal = data.portals.find((p) => p.id === id);
  const live = data.people.filter((p) => p.status !== 'disabled');

  const users = useMemo(() => {
    const t = q.trim().toLowerCase();
    return live
      .filter((p) => p.access[id] === 'on')
      .filter((p) => !t || `${p.name} ${p.email} ${p.title ?? ''}`.toLowerCase().includes(t))
      .filter((p) => !roleF || (p.role === 'company_admin' ? 'admin' : p.portalRole[id]) === roleF);
  }, [live, id, q, roleF]);
  const asked = live.filter((p) => p.access[id] === 'requested');
  const others = useMemo(() => {
    const t = add.trim().toLowerCase();
    if (!t) return [];
    return live.filter((p) => p.access[id] === 'off' && !everyPortal(p) && `${p.name} ${p.email} ${p.title ?? ''}`.toLowerCase().includes(t)).slice(0, 8);
  }, [live, id, add]);
  const pages = Math.max(1, Math.ceil(users.length / PAGE));
  const at = Math.min(page, pages - 1);
  const pick = (p: string) => (setId(p), setQ(''), setAdd(''), setRoleF(''), setPage(0));

  return (
    <>
      <div className="o-pp-portals" role="tablist" aria-label="Portal">
        {data.portals.map((p) => {
          const n = live.filter((x) => x.access[p.id] === 'on').length;
          const r = live.filter((x) => x.access[p.id] === 'requested').length;
          return (
            <button key={p.id} type="button" role="tab" aria-selected={p.id === id} className={`o-pp-portal ${p.id === id ? 'on' : ''}`} onClick={() => pick(p.id)}>
              <strong>{p.name}</strong>
              <span>
                {n} {n === 1 ? 'person' : 'people'}
                {r > 0 && <em> · {r} asked</em>}
              </span>
            </button>
          );
        })}
        {data.locked.map((p) => (
          <button key={p.id} type="button" className="o-pp-portal o-locked" onClick={() => onLocked(p.name)}>
            <strong>
              <Icon name="lock" size={12} /> {p.name}
            </strong>
            <span>Needs a subscription</span>
          </button>
        ))}
      </div>

      {portal && (
        <div className="o-pp-portal-body">
          <PortalFlow key={portal.id} portal={portal} flows={flows} data={data} />
          {asked.length > 0 && (
            <div className="o-panel">
              <h2 style={{ fontSize: 15 }}>Asked for {portal.name}</h2>
              <div className="o-stack" style={{ gap: 6 }}>
                {asked.map((p) => (
                  <div key={p.membershipId} className="o-row o-pp-line">
                    <span>
                      <strong>{p.name}</strong> <span className="faint">{shownEmail(p.email)}</span>
                    </span>
                    <Button size="small" variant="ok" onClick={() => change(p, id, 'grant')}>
                      Approve
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="o-panel">
            <h2 style={{ fontSize: 15 }}>Give {portal.name} to someone</h2>
            <input className="o-input" placeholder="Type a name or email" value={add} onChange={(e) => setAdd(e.target.value)} aria-label={`Find someone to give ${portal.name}`} />
            {add.trim() && (
              <div className="o-stack" style={{ gap: 6, marginTop: 8 }}>
                {others.length === 0 && (
                  <span className="faint" style={{ fontSize: 12 }}>
                    Nobody without {portal.name} matches.
                  </span>
                )}
                {others.map((p) => (
                  <div key={p.membershipId} className="o-row o-pp-line">
                    <span>
                      <strong>{p.name}</strong>{' '}
                      <span className="faint">
                        {shownEmail(p.email)}
                        {p.title ? ` · ${p.title}` : ''}
                      </span>
                    </span>
                    <Button size="small" variant="ok" onClick={() => change(p, id, 'grant')}>
                      Give access
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="o-pp-tools">
            <input className="o-input" placeholder={`Search people in ${portal.name}`} value={q} onChange={(e) => (setQ(e.target.value), setPage(0))} aria-label={`Search people in ${portal.name}`} />
            {portal.roles && (
              <select className="o-select" value={roleF} onChange={(e) => (setRoleF(e.target.value), setPage(0))} aria-label={`${portal.name} role`}>
                <option value="">Every role</option>
                {portal.roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            )}
            <span className="faint o-pp-count">{users.length} with access</span>
          </div>
          <div className="o-panel flush">
            <div className="o-scroll">
              <table className="o-table o-pp-table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Company role</th>
                    {(portal.roles || id === 'timesheet') && <th>Role in {portal.name}</th>}
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {users.length === 0 && (
                    <tr>
                      <td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                        Nobody {q || roleF ? 'matches' : `uses ${portal.name} yet`}.
                      </td>
                    </tr>
                  )}
                  {users.slice(at * PAGE, at * PAGE + PAGE).map((p) => (
                    <tr key={p.membershipId}>
                      <td>
                        <strong>{p.name}</strong>
                        <div className="faint o-pp-sub">
                          {shownEmail(p.email)}
                          {p.title ? ` · ${p.title}` : ''}
                        </div>
                      </td>
                      <td className="muted o-pp-role">{data.roleNames[p.role] ?? p.role}</td>
                      {!portal.roles && id === 'timesheet' && (
                        <td>
                          {p.role === 'company_admin' ? (
                            <span className="faint">Admin</span>
                          ) : isNoLogin(p.email) ? (
                            <span className="faint">Worker (crew, no login)</span>
                          ) : (
                            <select className="o-select" value={p.role} onChange={(e) => setTimesheetRole(p, e.target.value as TsRole)} aria-label={`Timesheet role for ${p.name}`}>
                              {TS_ROLES.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.label}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                      )}
                      {portal.roles && (
                        <td>
                          {p.role === 'company_admin' ? (
                            <span className="faint">{roleLabel(p, portal)}</span>
                          ) : (
                            <select className="o-select" value={p.portalRole[id] ?? ''} onChange={(e) => setRole(p, id, e.target.value)} aria-label={`${portal.name} role for ${p.name}`}>
                              {portal.roles
                                .filter((r) => r.id !== 'admin')
                                .map((r) => (
                                  <option key={r.id} value={r.id}>
                                    {r.label}
                                  </option>
                                ))}
                            </select>
                          )}
                        </td>
                      )}
                      <td className="o-pp-act">
                        {everyPortal(p) ? (
                          <span className="faint" style={{ fontSize: 12 }}>
                            Always on
                          </span>
                        ) : (
                          <Button size="small" onClick={() => change(p, id, 'remove')}>
                            Remove
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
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
        </div>
      )}
      {dialog}
    </>
  );
}
