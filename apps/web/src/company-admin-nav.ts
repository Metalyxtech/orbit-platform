import type { SessionContext } from '@orbit/core';
import { portalNavItems } from './portal-nav';
import { portalModules } from './portals';

export type AdminNavItem = { href: string; label: string; group: string };

/**
 * The one Company admin menu: company-wide pages first, then every portal's settings under the
 * portal's name. Used by the Management workspace and by every portal's sidebar.
 */
export function companyAdminItems(
  ctx: Pick<SessionContext, 'role'>,
  portals: string[],
  roles: Record<string, string | null>,
): AdminNavItem[] {
  if (ctx.role !== 'company_admin') return [];
  const items: AdminNavItem[] = [
    { href: '/manage/company/people', label: 'People and portals', group: 'Company' },
    { href: '/manage/company/portals', label: 'Company portals', group: 'Company' },
    // Who approves what in every portal: Timesheet and HR chosen there, the others linked.
    { href: '/manage/company/approvals', label: 'Approval workflows', group: 'Company' },
    { href: '/manage/company/billing', label: 'Plan and billing', group: 'Company' },
    // Every SteelConnect360 invoice the company has had, with Excel and CSV download.
    { href: '/manage/company/invoices', label: 'Invoices', group: 'Company' },
    // Which languages people can use (Hindi, Tamil, Urdu, French, German...).
    { href: '/manage/company/languages', label: 'Languages', group: 'Company' },
    // The company's own names for roles (Management as GM, Owner or Director...).
    { href: '/manage/company/roles', label: 'Role names', group: 'Company' },
    // Tally, Zoho Books, QuickBooks or Xero: Sales invoices and Purchase bills.
    { href: '/manage/company/accounting', label: 'Accounting', group: 'Company' },
    { href: '/manage/company/history', label: 'Change history', group: 'Company' },
    { href: '/manage/company/legal', label: 'Terms and privacy', group: 'Company' },
    // Ask SteelConnect360 for a custom portal or changes (open to every company admin).
    { href: '/manage/company/custom', label: 'Custom portals', group: 'Company' },
  ];
  for (const p of portals.filter((x) => portalModules[x])) {
    const group = portalModules[p].manifest.name;
    for (const n of portalNavItems(p, ctx, {}, roles[p] ?? null).filter((x) => x.section === 'admin')) items.push({ href: n.href, label: n.label, group });
  }
  return items;
}
