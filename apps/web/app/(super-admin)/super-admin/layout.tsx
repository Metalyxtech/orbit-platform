import type { ReactNode } from 'react';
import { requireSuperAdminPage } from './data';
import { SideFoot } from '@orbit/ui';
import { SuperShell } from './SuperNav';
import { superAdminBadges } from './badges';
import { asSuperAdmin } from '@/activity/platform';
import { needsReply } from '@/helpdesk/data';
import { HelpdeskPopup } from './HelpdeskPopup';

export const dynamic = 'force-dynamic';

/** Super Admin shell: manufacturing and CRM clients each have their own menu. */
export default async function SuperAdminLayout({ children }: { children: ReactNode }) {
  const me = await requireSuperAdminPage();
  const { requests: total, payments, custom } = await superAdminBadges(me.userId);
  // Help desk conversations waiting on SteelConnect360 (0 before migration 0051).
  const helpdesk = await asSuperAdmin(me.userId, needsReply).catch(() => 0);
  return (
    <>
      <SuperShell
        badges={{ requests: total, payments, custom, helpdesk }}
        foot={
          <SideFoot name={me.name} title="Super Admin">
            {me.hasCompany && <a href="/">Back to portals</a>}
          </SideFoot>
        }
      >
        {children}
      </SuperShell>
      <HelpdeskPopup />
    </>
  );
}
