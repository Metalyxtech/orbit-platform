import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { langInfo } from '@orbit/core/i18n';
import { currentLanguage, getSession, query } from '@orbit/core/next';
import { AppShell, LanguageProvider, WorkspaceMenu } from '@orbit/ui';
import { approvals } from '@orbit/portal-timesheet/server';
import { canControl, heldCount } from '@orbit/core/holds';
import { BillingBanner } from '@/billing/BillingBanner';
import { SupportBanner } from '@/SupportBanner';
import { HelpChatMount } from '@/helpdesk/HelpChatMount';
import { SubscriptionGate } from '@/billing/lock';
import { unreadCount } from '@/messages';
import { isManager, workspaceFor } from '@/management/workspaces';
import { accessiblePortals, lockedPortals } from '@/portal-access';
import { portalNavItems } from '@/portal-nav';
import { portalRolesFor, queueCounts } from '@/portal-role';
import { BRAND, portalModules } from '@/portals';
import { setMyLanguageAction, switchCompanyAction } from '@/session-actions';
import { navLabel } from '@/i18n/nav';
import { canSearch } from '@/activity/access';
import { GlobalSearch } from '@/activity/GlobalSearch';
import { requireAgreement } from '@/legal/gate';
import { projectDocsOn } from '@/project-docs';
import { workspaceModules } from '@/workspace-menu';
import { companyRoleName, portalRoleName, readRoleNames } from '@/role-names';

export const dynamic = 'force-dynamic';

export default async function PortalLayout({ children, params }: { children: ReactNode; params: Promise<{ portal: string }> }) {
  const { portal } = await params;
  const mod = portalModules[portal];
  if (!mod) notFound();
  await requireAgreement(await getSession());

  const { ctx, enabled, waiting, unread, roles, docs, badges, myApprovals, held, roleNames, locked } = await query(async (tx, ctx) => {
    const enabled = await accessiblePortals(tx, ctx);
    // Waiting counts for every portal: the sidebar's portal tiles show which one needs attention.
    const badges = await queueCounts(tx, ctx, enabled.filter((p) => portalModules[p]));
    return {
      ctx,
      enabled,
      badges,
      waiting: badges[portal] ?? 0,
      unread: await unreadCount(tx, ctx),
      roles: await portalRolesFor(tx, ctx, Object.keys(portalModules)),
      docs: await projectDocsOn(tx, ctx),
      myApprovals: isManager(ctx) ? await approvals.countMine(tx, ctx) : 0,
      held: canControl(ctx) ? await heldCount(tx, ctx.companyId) : 0,
      locked: await lockedPortals(tx, ctx.companyId),
      roleNames: await readRoleNames(tx, ctx.companyId),
    };
  });
  const portalRole = roles[portal];
  // A portal outside the paid plan gets the "needs a subscription" page; any other closed portal goes home.
  if (!enabled.includes(portal)) redirect(locked.includes(portal) ? `/manage/locked?portal=${portal}` : '/');
  const session = await getSession();
  const companies = session.state === 'ok' ? session.companies : [];

  const nav = portalNavItems(portal, ctx, { approvals: waiting }, portalRole);
  // The footer shows who the person is in this portal (e.g. "Estimator · Sales"), not their job title elsewhere.
  // Both use the company's own role names (Company admin > Role names).
  const roleHere = portalRoleName(roleNames, portal, portalRole) ?? companyRoleName(roleNames, ctx.role);
  // Menu labels in the person's language (admin settings stay in English).
  const language = await currentLanguage();
  const tr = navLabel(language.lang);
  const shellNav = nav.filter((n) => n.section !== 'admin').map((n) => ({ ...n, label: tr(n.label), menu: n.menu ? tr(n.menu) : undefined }));
  // The same sidebar as the Management workspace: Home and portal tiles, the picked one's menu below.
  const modules = workspaceModules(ctx, workspaceFor(ctx), enabled, { waiting: myApprovals, unread, badges, roles, projectDocs: docs, held, locked }, tr);

  const shell = (
    <AppShell
      brand={portal === 'estatedesk' ? 'EstateDesk' : BRAND}
      companyName={ctx.companyName}
      portalName={mod.manifest.name}
      portals={enabled.filter((p) => portalModules[p]).map((p) => ({ id: p, name: portalModules[p].manifest.name }))}
      companies={companies}
      onSwitchCompany={switchCompanyAction}
      nav={shellNav}
      user={{ name: ctx.name, title: `${roleHere} · ${mod.manifest.name}` }}
      signOutHref="/auth/sign-out"
      languages={language.offered.map((l) => ({ code: l, label: langInfo(l).native }))}
      language={language.lang}
      languageLabel={tr('Language')}
      onLanguage={setMyLanguageAction}
      search={canSearch(ctx) ? <GlobalSearch /> : undefined}
      menu={<WorkspaceMenu modules={modules} />}
    >
      <SupportBanner />
      <BillingBanner role={ctx.role} />
      {ctx.companyStage === 'sandbox' && (
        <div className="o-banner info" style={{ borderRadius: 0 }}>
          Sandbox company: emails only go to verified test addresses.
        </div>
      )}
      <SubscriptionGate role={ctx.role}>
        <LanguageProvider lang={language.lang} dir={language.dir}>
          {children}
        </LanguageProvider>
      </SubscriptionGate>
      <HelpChatMount />
    </AppShell>
  );
  // The CRM has its own colours, sidebar included.
  return portal === 'estatedesk' ? <div className="crm-theme">{shell}</div> : shell;
}
