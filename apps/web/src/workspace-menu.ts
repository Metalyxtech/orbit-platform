import type { SessionContext } from '@orbit/core';
import type { MenuEntry, MenuSection, WorkspaceModule } from '@orbit/ui';
import { companyAdminItems } from '@/company-admin-nav';
import type { Workspace } from '@/management/types';
import { portalNavItems } from '@/portal-nav';
import { portalModules } from '@/portals';
import { PROJECT_DOCS_HREF } from '@/project-docs';

// The sidebar for everyone, in the Management workspace and inside every portal alike:
//   tiles at the top: Home, then one per portal the person can open;
//   below: the picked tile's menu, grouped under headings (no drop-downs to open).
// Home holds the common pages (overview, approvals, messages, control, projects, company admin);
// a portal holds its insights, its pages grouped by its own menus, and its settings for admins.

export type WorkspaceCounts = {
  waiting: number;
  unread: number;
  badges: Record<string, number>;
  roles: Record<string, string | null>;
  projectDocs?: boolean;
  held?: number;
  /** Portals switched on but outside the paid plan: listed for admins with a lock, opening the "needs a subscription" page. */
  locked?: string[];
};

const PORTAL_ICON: Record<string, string> = { timesheet: 'calendar', procurement: 'cart', sales: 'trend', production: 'wrench', quality: 'badge', hr: 'team', estatedesk: 'building' };

// Who sees Cost rates (the same people costing.canFillRates lets fill one).
const COST_ROLES = new Set(['project_manager', 'management', 'company_admin']);
const COST_PRODUCTION = new Set(['engineer', 'manager', 'gm', 'admin']);

const section = (title: string | undefined, entries: (MenuEntry | false | undefined)[]): MenuSection => ({ title, entries: entries.filter(Boolean) as MenuEntry[] });

export function workspaceModules(ctx: SessionContext, ws: Workspace, portals: string[], c: WorkspaceCounts, tr: (label: string) => string = (l) => l): WorkspaceModule[] {
  const open = portals.filter((p) => portalModules[p]);
  const manager = ws.roles.includes(ctx.role);
  const control = ctx.role === 'management' || ctx.role === 'company_admin';
  const admin = companyAdminItems(ctx, open, c.roles);
  const docs = c.projectDocs ? { href: PROJECT_DOCS_HREF, label: tr('Project documents') } : false;

  const home: WorkspaceModule = {
    id: 'home',
    label: tr('Home'),
    icon: 'grid',
    href: manager ? '/manage' : '/manage/home',
    match: ['/manage'],
    sections: [
      section(tr('Today'), [
        manager && { href: '/manage', label: tr('Overview') },
        // Every role: a card per portal with a small card for each thing they can do there.
        { href: '/manage/home', label: manager ? 'My activities' : tr('Dashboard') },
        manager && { href: '/manage/approvals', label: tr('My approvals'), badge: c.waiting },
        { href: '/manage/messages', label: tr('Messages'), badge: c.unread },
        // Everyone: the company's approval flows, read-only (set in Company admin > Approval workflows).
        { href: '/manage/flows', label: tr('Approval flows') },
      ]),
      section(tr('Control'), [
        control && { href: '/manage/control', label: tr('Process control'), badge: c.held },
        // Management reads the change history here; company admins find it under Company admin.
        ctx.role === 'management' && { href: '/manage/company/history', label: tr('Change history') },
      ]),
      section(tr('Projects'), [
        control && { href: '/manage/teams', label: tr('Project teams') },
        // Project costing: the GM's report, and the cost rates engineers and managers fill in.
        control && { href: '/manage/costs', label: tr('Project costs') },
        (COST_ROLES.has(ctx.role) || COST_PRODUCTION.has(c.roles.production ?? '')) && { href: '/manage/cost-rates', label: tr('Cost rates') },
        docs,
      ]),
      section(
        tr('Not in your plan'),
        (control ? (c.locked ?? []) : []).filter((p) => portalModules[p]).map((p) => ({ href: `/manage/locked?portal=${p}`, label: portalModules[p].manifest.name, icon: 'lock' })),
      ),
      section('Company admin', admin.filter((n) => n.group === 'Company').map((n) => ({ href: n.href, label: n.label }))),
    ].filter((s) => s.entries.length),
  };

  const tiles = open.map((p): WorkspaceModule => {
    const name = portalModules[p].manifest.name;
    const items = portalNavItems(p, ctx, { approvals: c.badges[p] }, c.roles[p]).filter((n) => n.section === 'main');
    // Pages outside a drop-down first, then one heading per drop-down of the portal's menu.
    const menus = [...new Set(items.map((n) => n.menu).filter((m): m is string => !!m))];
    const link = (n: (typeof items)[number]) => ({ href: n.href, label: tr(n.label), badge: n.badge });
    return {
      id: p,
      label: tr(name),
      icon: PORTAL_ICON[p] ?? 'puzzle',
      href: manager ? `/manage/${p}/activity` : `/${p}`,
      match: [`/${p}`, `/manage/${p}`],
      sections: [
        section(tr(name), [
          manager && { href: `/manage/${p}/activity`, label: tr('Approvals and activity') },
          manager && !!ws.modules[p] && { href: `/manage/${p}`, label: tr('Insights and charts') },
          ...items.filter((n) => !n.menu).map(link),
        ]),
        ...menus.map((m) => section(tr(m), items.filter((n) => n.menu === m).map(link))),
        section('Settings', admin.filter((n) => n.group === name).map((n) => ({ href: n.href, label: n.label }))),
      ].filter((s) => s.entries.length),
    };
  });
  return [home, ...tiles];
}
