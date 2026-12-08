'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, useToast } from '@orbit/ui';
import type { ApprovalSetup } from '@/company-admin/approval-chains';
import { changePersonPortalAction, setPersonPortalRoleAction } from '../actions';
import { setAdminCoverAction } from './actions';

// Puts someone on a portal role: a company admin (who then takes the role, "covers" it) or a
// person (who gets the portal too when they do not have it). Company admins are listed first.
// Used on the role cards and inside each box of a flow.

export type RolePortal = ApprovalSetup['roleBased'][number];
const ADMIN = 'admin:';

export function AddToRole({ portal, role, label, onDone, autoFocus }: { portal: RolePortal; role: string; label: string; onDone?: () => void; autoFocus?: boolean }) {
  const toast = useToast();
  const router = useRouter();
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const holders = new Set((portal.roles.find((r) => r.id === role)?.people ?? []).map((p) => p.id));
  const admins = portal.coverable.includes(role) ? portal.admins.filter((a) => !holders.has(a.id)) : [];
  const people = portal.candidates.filter((c) => !holders.has(c.id));

  async function add() {
    setBusy(true);
    let res: { ok: boolean; error?: string };
    let done = '';
    if (pick.startsWith(ADMIN)) {
      const a = portal.admins.find((x) => x.id === pick.slice(ADMIN.length));
      if (!a) return setBusy(false);
      res = await setAdminCoverAction({ membershipId: a.id, portal: portal.id, role, on: true });
      done = `${a.name} (admin) now also works as ${label} in ${portal.name}.`;
    } else {
      const c = portal.candidates.find((x) => x.id === pick);
      if (!c) return setBusy(false);
      const grant = c.on ? { ok: true as const } : await changePersonPortalAction({ membershipId: c.id, portal: portal.id, action: 'grant' });
      res = grant.ok ? await setPersonPortalRoleAction({ membershipId: c.id, portal: portal.id, role }) : grant;
      done = `${c.name} is now ${label} in ${portal.name}.`;
    }
    setBusy(false);
    if (!res.ok) return toast(res.error ?? 'Could not save', 'bad');
    toast(done);
    setPick('');
    router.refresh();
    onDone?.();
  }

  if (!admins.length && !people.length) return <p className="faint o-rt-none">Everyone who can take this role already has it.</p>;
  return (
    <div className="o-rt-add">
      <select className="o-select" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={`Add a person as ${label}`} autoFocus={autoFocus}>
        <option value="">+ Add a person…</option>
        {admins.length > 0 && (
          <optgroup label="Company admin (takes this role)">
            {admins.map((a) => (
              <option key={a.id} value={ADMIN + a.id}>
                {a.name} (admin)
              </option>
            ))}
          </optgroup>
        )}
        {people.length > 0 && (
          <optgroup label="People">
            {people.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.on ? '' : ' (also gets this portal)'}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <Button size="small" variant="primary" disabled={!pick || busy} onClick={add}>
        {busy ? 'Adding…' : 'Add'}
      </Button>
    </div>
  );
}
