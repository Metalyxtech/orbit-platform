'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useConfirm, useToast } from '@orbit/ui';
import { setPersonPortalRoleAction } from '../actions';
import { setAdminCoverAction } from './actions';
import { AddToRole, type RolePortal } from './AddToRole';
import { FlowChain, type Linked } from './FlowChain';

// A portal that approves by role (Purchase, Sales, Production, Quality): who holds each approving
// role. Add a person (they get the portal too), or take one off. A manager working in two portals
// is simply added in both. A company admin can take any role too (they cover it), and by default
// covers the roles nobody holds.
type Portal = RolePortal;

function RoleCard({ portal, role }: { portal: Portal; role: Portal['roles'][number] }) {
  const toast = useToast();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  function takeOff(p: { id: string; name: string; admin: boolean }) {
    if (p.admin)
      return confirm({
        title: `Take ${p.name} off ${role.label}?`,
        body: `${p.name} stays company admin in ${portal.name} but no longer works as ${role.label}. Someone else should hold this role.`,
        label: 'Take off',
        danger: true,
        run: async () => {
          const res = await setAdminCoverAction({ membershipId: p.id, portal: portal.id, role: role.id, on: false });
          if (!res.ok) return toast(res.error, 'bad');
          toast(`${p.name} no longer works as ${role.label}.`);
        },
      });
    if (!portal.defaultRole) return toast(`Change ${p.name}’s role in People and portals`, 'bad');
    confirm({
      title: `Take ${p.name} off ${role.label}?`,
      body: `${p.name} stays in ${portal.name} but no longer approves there.`,
      label: 'Take off',
      danger: true,
      run: async () => {
        const res = await setPersonPortalRoleAction({ membershipId: p.id, portal: portal.id, role: portal.defaultRole! });
        if (!res.ok) return toast(res.error, 'bad');
        toast(`${p.name} no longer approves in ${portal.name}.`);
        router.refresh();
      },
    });
  }

  return (
    <div className={`o-rt-card ${role.people.length ? '' : 'empty'}`}>
      <div className="o-rt-head">
        <strong>{role.label}</strong>
        <span className="faint">{role.people.length ? `${role.people.length} ${role.people.length === 1 ? 'person' : 'people'}` : 'Nobody yet'}</span>
      </div>
      <div className="o-rt-people">
        {role.people.map((p) => (
          <span key={p.id} className="o-rt-chip">
            {p.name}
            {p.admin && <em className="faint"> (admin)</em>}
            <button type="button" aria-label={`Take ${p.name} off ${role.label}`} onClick={() => takeOff(p)}>
              ×
            </button>
          </span>
        ))}
      </div>
      <AddToRole portal={portal} role={role.id} label={role.label} />
      {dialog}
    </div>
  );
}

export function RoleTab({ portal, flows, open, viewOnlyLabel }: { portal: Portal; flows: Linked[]; open: (portal: string) => void; viewOnlyLabel: string }) {
  return (
    <div className="o-rt">
      <p className="muted" style={{ margin: 0 }}>
        In {portal.name}, requests go to the people in these roles. Add or take off people here. Someone who manages two portals is added in both.
      </p>
      {flows.length > 0 && (
        <>
          <h2 className="o-rt-title">Approval flow</h2>
          {flows.map((l) => (
            <FlowChain key={l.id} l={l} open={open} viewOnlyLabel={viewOnlyLabel} portals={[portal]} />
          ))}
          <h2 className="o-rt-title" id="o-rt-roles">
            Who holds each role
          </h2>
        </>
      )}
      {portal.roles.length === 0 ? (
        <p className="faint">{portal.name} has no approval step switched on.</p>
      ) : (
        <div className="o-rt-grid">
          {portal.roles.map((r) => (
            <RoleCard key={r.id} portal={portal} role={r} />
          ))}
        </div>
      )}
      {portal.settings && (
        <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
          Order of steps and amount limits are in <Link href={portal.settings}>{portal.name} settings ›</Link>
        </p>
      )}
    </div>
  );
}
