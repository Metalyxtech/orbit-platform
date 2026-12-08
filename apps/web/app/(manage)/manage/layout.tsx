import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { getSession, query } from '@orbit/core/next';
import { approvals } from '@orbit/portal-timesheet/server';
import { NotificationCenter, SideFoot, WorkspaceMenu } from '@orbit/ui';
import { BillingBanner } from '@/billing/BillingBanner';
import { SupportBanner } from '@/SupportBanner';
import { HelpChatMount } from '@/helpdesk/HelpChatMount';
import { SubscriptionGate } from '@/billing/lock';
import { unreadCount } from '@/messages';
import { accessiblePortals, lockedPortals } from '@/portal-access';
import { portalRolesFor, queueCounts } from '@/portal-role';
import { companyRoleName, readRoleNames } from '@/role-names';
import { BRAND } from '@/portals';
import { workspaceFor } from '@/management/workspaces';
import { workspaceModules } from '@/workspace-menu';
import { CompanySwitcher } from '@/CompanySwitcher';
import { requireAgreement } from '@/legal/gate';
import { projectDocsOn } from '@/project-docs';
import { canControl, heldCount } from '@orbit/core/holds';
import { canSearch } from '@/activity/access';
import { GlobalSearch } from '@/activity/GlobalSearch';

export const dynamic = 'force-dynamic';

/** Management workspace (GM / CEO and company admins): one place above every portal. */
export default async function ManageLayout({ children }: { children: ReactNode }) {
  const s = await getSession();
  if (s.state !== 'ok') redirect('/');
  await requireAgreement(s);
  // Everyone can read and send messages here; the overview and approvals are for management and admins.
  const ws = workspaceFor(s.ctx);
  const d = await query(async (tx, ctx) => {
    const portals = await accessiblePortals(tx, ctx);
    return {
      portals,
      waiting: await approvals.countMine(tx, ctx),
      unread: await unreadCount(tx, ctx),
      badges: await queueCounts(tx, ctx, portals),
      roles: await portalRolesFor(tx, ctx, portals),
      projectDocs: await projectDocsOn(tx, ctx),
      held: canControl(ctx) ? await heldCount(tx, ctx.companyId) : 0,
      locked: await lockedPortals(tx, ctx.companyId),
      roleNames: await readRoleNames(tx, ctx.companyId),
    };
  });
  const ctx = s.ctx;
  // The company's name for the role, then the person's own job title when it says something more.
  const footTitle = (role: string, title: string | null | undefined) => (title && title.toLowerCase() !== role.toLowerCase() ? `${role} · ${title}` : role);
  return (
    <div className="o-shell">
      <aside className="o-side">
        <div className="o-brand">
          <div className="o-brand-mark" aria-hidden />
          <div>
            <div className="o-brand-name">{BRAND}</div>
            <div className="o-brand-co">{ctx.companyName}</div>
          </div>
          <NotificationCenter />
        </div>
        {canSearch(ctx) && <GlobalSearch />}
        <WorkspaceMenu modules={workspaceModules(ctx, ws, d.portals, d)} />
        <SideFoot name={ctx.name} title={footTitle(companyRoleName(d.roleNames, ctx.role), ctx.title)}>
          <CompanySwitcher companies={s.companies} current={ctx.companyId} />
        </SideFoot>
      </aside>
      <div className="o-main">
        <SupportBanner />
      <BillingBanner role={ctx.role} />
        {ctx.companyStage === 'sandbox' && (
          <div className="o-banner info" style={{ borderRadius: 0 }}>
            Sandbox company: emails only go to verified test addresses.
          </div>
        )}
        <SubscriptionGate role={ctx.role}>{children}</SubscriptionGate>
        <HelpChatMount />
      </div>
    </div>
  );
}
