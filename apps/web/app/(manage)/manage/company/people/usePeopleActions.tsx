'use client';
import { useRouter } from 'next/navigation';
import { useConfirm, useToast } from '@orbit/ui';
import type { PeopleData } from '@/company-admin/people';
import { changePersonPortalAction, setPersonPortalRoleAction, setTimesheetRoleAction } from '../actions';

export type Person = PeopleData['people'][number];
export type Portal = PeopleData['portals'][number];

export type TsRole = 'employee' | 'supervisor' | 'project_manager' | 'management';
/** Who does what in Timesheet (their company role). */
export const TS_ROLES: { id: TsRole; label: string; detail: string }[] = [
  { id: 'employee', label: 'Worker', detail: 'Fills in their own hours.' },
  { id: 'supervisor', label: 'Supervisor', detail: 'Checks the hours of the people they lead.' },
  { id: 'project_manager', label: 'Project manager / engineer', detail: 'Checks hours spent on their projects.' },
  { id: 'management', label: 'Manager', detail: 'Sees every portal and can approve as a manager.' },
];

/** Admins and management use every portal the company has. */
export const everyPortal = (p: Person) => p.role === 'company_admin' || p.role === 'management';

/** Give or remove a portal, and change a portal role, each after a plain confirmation. */
export function usePeopleActions(data: PeopleData) {
  const router = useRouter();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const name = (portal: string) => data.portals.find((x) => x.id === portal)?.name ?? portal;

  function change(p: Person, portal: string, action: 'grant' | 'remove') {
    confirm({
      title: action === 'grant' ? `Give ${p.name} ${name(portal)}?` : `Remove ${name(portal)} for ${p.name}?`,
      body: action === 'grant' ? `${p.name} can open ${name(portal)} straight away.` : `${p.name} can no longer open ${name(portal)}. Their records stay.`,
      label: action === 'grant' ? 'Give access' : 'Remove access',
      danger: action === 'remove',
      run: async () => {
        const res = await changePersonPortalAction({ membershipId: p.membershipId, portal, action });
        if (!res.ok) return toast(res.error, 'bad');
        toast(action === 'grant' ? `${p.name} can now open ${name(portal)}.` : `${name(portal)} removed for ${p.name}.`);
        router.refresh();
      },
    });
  }

  function setRole(p: Person, portal: string, role: string) {
    const label = data.portals.find((x) => x.id === portal)?.roles?.find((r) => r.id === role)?.label ?? role;
    confirm({
      title: `Make ${p.name} ${label.toLowerCase()} in ${name(portal)}?`,
      body: `${p.name} gets the ${label.toLowerCase()} menu, approvals and tasks in ${name(portal)}.`,
      label: 'Change role',
      run: async () => {
        const res = await setPersonPortalRoleAction({ membershipId: p.membershipId, portal, role });
        if (!res.ok) return toast(res.error, 'bad');
        toast(`${p.name}: ${name(portal)} role saved.`);
        router.refresh();
      },
    });
  }

  /** Timesheet roles are company roles: worker, supervisor, project manager, manager. */
  function setTimesheetRole(p: Person, role: TsRole) {
    const label = TS_ROLES.find((r) => r.id === role)?.label ?? role;
    confirm({
      title: `Make ${p.name} ${label.toLowerCase()}?`,
      body: `This is their role in the company, so it applies in every portal. ${TS_ROLES.find((r) => r.id === role)?.detail ?? ''}`,
      label: 'Change role',
      run: async () => {
        const res = await setTimesheetRoleAction({ membershipId: p.membershipId, role });
        if (!res.ok) return toast(res.error, 'bad');
        toast(`${p.name} is now ${label.toLowerCase()}.`);
        router.refresh();
      },
    });
  }

  const roleLabel = (p: Person, portal: Portal) => (p.role === 'company_admin' ? 'Admin' : (portal.roles?.find((r) => r.id === p.portalRole[portal.id])?.label ?? null));
  return { change, setRole, setTimesheetRole, roleLabel, dialog };
}
