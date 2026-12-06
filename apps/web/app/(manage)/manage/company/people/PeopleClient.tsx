'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Chip, Icon, useConfirm, useToast } from '@orbit/ui';
import type { PeopleData } from '@/company-admin/people';
import { PlanLockDialog } from '@/billing/PlanLock';
import { RemoveMemberButton } from '@/company-admin/RemoveMemberButton';
import { AddPersonWizard } from './AddPersonWizard';
import { changePersonPortalAction, removePersonAction, setPersonPortalRoleAction } from '../actions';
import { shownEmail } from '@orbit/core/no-login';

type Person = PeopleData['people'][number];

export function PeopleClient({ data, me, seats }: { data: PeopleData; me: string; seats: { used: number; total: number } | null }) {
  const router = useRouter();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const { confirm, dialog } = useConfirm();
  const [q, setQ] = useState('');
  // A portal switched on but outside the paid plan: its column shows locked, with "needs a subscription".
  const [lock, setLock] = useState<string | null>(null);
  const openNames = data.portals.map((p) => p.name);
  const name = (p: string) => data.portals.find((x) => x.id === p)?.name ?? p;
  const rows = data.people.filter((p) => !q || `${p.name} ${p.email} ${p.title ?? ''}`.toLowerCase().includes(q.toLowerCase()));

  function change(p: Person, portal: string, action: 'grant' | 'remove') {
    confirm({
      title: action === 'grant' ? `Give ${p.name} ${name(portal)}?` : `Remove ${name(portal)} for ${p.name}?`,
      body: action === 'grant' ? `${p.name} can open ${name(portal)} straight away.` : `${p.name} can no longer open ${name(portal)}. Their records stay.`,
      label: action === 'grant' ? 'Give access' : 'Remove access',
      danger: action === 'remove',
      run: () => void doChange(p, portal, action),
    });
  }
  async function doChange(p: Person, portal: string, action: 'grant' | 'remove') {
    const res = await changePersonPortalAction({ membershipId: p.membershipId, portal, action });
    if (!res.ok) return toast(res.error, 'bad');
    toast(action === 'grant' ? `${p.name} can now open ${name(portal)}.` : `${name(portal)} removed for ${p.name}.`);
    router.refresh();
  }
  function setRole(p: Person, portal: string, role: string) {
    const label = data.portals.find((x) => x.id === portal)?.roles?.find((r) => r.id === role)?.label ?? role;
    confirm({
      title: `Make ${p.name} ${label.toLowerCase()} in ${name(portal)}?`,
      body: `${p.name} gets the ${label.toLowerCase()} menu, approvals and tasks in ${name(portal)}.`,
      label: 'Change role',
      run: () => void doSetRole(p, portal, role),
    });
  }
  async function doSetRole(p: Person, portal: string, role: string) {
    const res = await setPersonPortalRoleAction({ membershipId: p.membershipId, portal, role });
    if (!res.ok) return toast(res.error, 'bad');
    toast(`${p.name}: ${name(portal)} role saved.`);
    router.refresh();
  }

  return (
    <div className="o-page">
      <div className="o-page-head">
        <div>
          <h1>People and portals</h1>
          <p>Give each person the portals your company has, and their role inside each. Changes apply straight away. New portals for the company are requested in Company portals.</p>
        </div>
        <div className="o-row">
          <Link className="o-btn" href="/manage/company/portals">
            Company portals
          </Link>
          <Button variant="primary" onClick={() => setAdding(true)}>
            Add person
          </Button>
        </div>
      </div>
      {seats && (
        <div className={`o-banner${seats.used >= seats.total ? ' hivis' : ''}`} role="status">
          <strong>
            {seats.used} of {seats.total} seats in use
          </strong>
          {seats.used >= seats.total
            ? '. Every seat is taken: buy more seats to add someone (management viewers, up to 2, do not need one).'
            : `. ${seats.total - seats.used} free to give to new people at no extra cost.`}{' '}
          <Link href="/manage/company/billing">{seats.used >= seats.total ? 'Buy more seats' : 'Seats and billing'}</Link>
        </div>
      )}
      {adding && <AddPersonWizard portals={data.portals} locked={data.locked} onLocked={setLock} roleNames={data.roleNames} people={data.people} onDone={() => setAdding(false)} />}
      <div className="o-row">
        <input className="o-input" style={{ maxWidth: 320 }} placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
        <span className="faint" style={{ fontSize: 12 }}>
          {rows.length} people
        </span>
      </div>
      <div className="o-panel flush">
        <div className="o-scroll">
          <table className="o-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Company role</th>
                {data.portals.map((p) => (
                  <th key={p.id}>{p.name}</th>
                ))}
                {data.locked.map((p) => (
                  <th key={p.id} className="o-locked">
                    <Icon name="lock" size={12} /> {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.membershipId}>
                  <td>
                    <strong>{p.name}</strong>
                    {p.membershipId === me && <span className="faint"> (you)</span>}
                    <div className="faint" style={{ fontSize: 11 }}>
                      {shownEmail(p.email)}
                      {p.title ? ` · ${p.title}` : ''}
                    </div>
                    {p.status !== 'active' && <Chip tone={p.status === 'pending' ? 'warn' : 'bad'}>{p.status === 'pending' ? 'Waiting to join' : 'Blocked'}</Chip>}
                    {p.membershipId !== me && (
                      <div style={{ marginTop: 6 }}>
                        <RemoveMemberButton name={p.name} company="this company" remove={(typed) => removePersonAction(p.membershipId, typed)} />
                      </div>
                    )}
                  </td>
                  <td className="muted" style={{ fontSize: 12 }}>
                    {data.roleNames[p.role] ?? p.role}
                  </td>
                  {data.portals.map((portal) => {
                    const a = p.access[portal.id];
                    const all = p.role === 'company_admin' || p.role === 'management';
                    return (
                      <td key={portal.id} style={{ minWidth: 190 }}>
                        <div className="o-stack" style={{ gap: 6 }}>
                          <div className="o-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                            <Chip tone={a === 'on' ? 'ok' : a === 'requested' ? 'warn' : 'grey'}>{a === 'on' ? 'On' : a === 'requested' ? 'Asked for' : 'Off'}</Chip>
                            {!all && p.status !== 'disabled' && (
                              <Button size="small" variant={a === 'on' ? undefined : 'ok'} onClick={() => change(p, portal.id, a === 'on' ? 'remove' : 'grant')}>
                                {a === 'on' ? 'Remove' : a === 'requested' ? 'Approve' : 'Give access'}
                              </Button>
                            )}
                          </div>
                          {portal.roles && a !== 'off' && (
                            p.role === 'company_admin' ? (
                              <span className="faint" style={{ fontSize: 11 }}>Admin</span>
                            ) : (
                              <select className="o-select" style={{ fontSize: 12, padding: '4px 6px' }} value={p.portalRole[portal.id] ?? ''} onChange={(e) => setRole(p, portal.id, e.target.value)} aria-label={`${portal.name} role for ${p.name}`}>
                                {portal.roles
                                  .filter((r) => r.id !== 'admin')
                                  .map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {r.label}
                                    </option>
                                  ))}
                              </select>
                            )
                          )}
                        </div>
                      </td>
                    );
                  })}
                  {data.locked.map((portal) => (
                    <td key={portal.id} className="o-locked">
                      <button type="button" className="o-btn small" onClick={() => setLock(portal.name)} aria-label={`${portal.name} for ${p.name}: needs a subscription`}>
                        <Icon name="lock" size={12} /> Needs subscription
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {dialog}
      <PlanLockDialog portal={lock} planPortals={openNames} admin onClose={() => setLock(null)} />
    </div>
  );
}

