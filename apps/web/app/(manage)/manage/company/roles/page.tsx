import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { accessiblePortals } from '@/portal-access';
import { portalModules } from '@/portals';
import { COMPANY_ROLES, MAX_ROLE_NAME, readRoleNames, SUGGESTIONS } from '@/role-names';
import { RoleNamesClient } from './RoleNamesClient';

export const dynamic = 'force-dynamic';

/** Company admin > Role names: the company's own name for each role, shown everywhere people see their role. */
export default async function RoleNames() {
  const s = await getSession();
  if (s.state !== 'ok' || s.ctx.role !== 'company_admin') redirect('/manage');
  const d = await query(async (tx, ctx) => ({ names: await readRoleNames(tx, ctx.companyId), portals: await accessiblePortals(tx, ctx) }));
  const portals = d.portals
    .filter((p) => portalModules[p]?.manifest.portalRoles?.length)
    .map((p) => ({
      id: p,
      name: portalModules[p].manifest.name,
      roles: portalModules[p].manifest.portalRoles!.map((r) => ({ id: r.id, standard: r.label, detail: r.detail })),
    }));
  return (
    <>
      <header className="o-top">
        <strong>Role names</strong>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>Role names</h1>
            <p>
              Call each role what your company calls it: Management can be GM, Owner or Director; a small company can name the admin Owner. The new name shows
              in the menu, on People and portals and in each portal. Only the name changes: what the role can see and approve stays the same.
            </p>
          </div>
        </div>
        <RoleNamesClient
          companyRoles={COMPANY_ROLES.map((r) => ({ id: r.id, standard: r.label, detail: r.detail, suggestions: SUGGESTIONS[r.id] ?? [] }))}
          portals={portals}
          names={d.names}
          max={MAX_ROLE_NAME}
        />
      </div>
    </>
  );
}
