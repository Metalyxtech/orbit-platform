import type { ReactNode } from 'react';
import { requireSuperAdminPage } from './data';
import { SideFoot } from '@orbit/ui';
import { SuperNav } from './SuperNav';
import { superAdminBadges } from './badges';
import { asSuperAdmin } from '@/activity/platform';
import { needsReply } from '@/helpdesk/data';
import { HelpdeskPopup } from './HelpdeskPopup';

export const dynamic = 'force-dynamic';

/** Super Admin shell: its own sidebar, so new sections slot in as menu items. */
export default async function SuperAdminLayout({ children }: { children: ReactNode }) {
  const me = await requireSuperAdminPage();
  const { requests: total, payments, custom } = await superAdminBadges(me.userId);
  // Help desk conversations waiting on SteelConnect360 (0 before migration 0051).
  const helpdesk = await asSuperAdmin(me.userId, needsReply).catch(() => 0);
  return (
    <div className="o-shell">
      <aside className="o-side">
        <div className="o-brand">
          <div className="o-brand-mark" aria-hidden />
          <div>
            <div className="o-brand-name">SteelConnect360</div>
            <div className="o-brand-co">Super Admin</div>
          </div>
        </div>
        <div className="o-nav-title">Platform</div>
        <SuperNav requests={total} payments={payments} custom={custom} helpdesk={helpdesk} />
        <SideFoot name={me.name} title="Super Admin">
          {me.hasCompany && <a href="/">Back to portals</a>}
        </SideFoot>
      </aside>
      <div className="o-main">{children}</div>
      <HelpdeskPopup />
    </div>
  );
}
