import type { SessionContext } from '@orbit/core';
import type { Tx } from '@orbit/db';
import { companyAdminItems } from '../company-admin-nav';
import { inboxItems } from '../inbox';
import { unreadCount } from '../messages';
import { accessiblePortals } from '../portal-access';
import { portalNavItems } from '../portal-nav';
import { portalRolesFor, queueCounts } from '../portal-role';
import { portalModules } from '../portals';
import { companyRoleName, portalRoleName, readRoleNames } from '../role-names';

// "My dashboard": every portal the person can open, as a card holding one small card per thing
// they can do there (their own menu, so a store keeper sees store work and an engineer sees
// requests). Company admins also get the company admin pages as cards.

/** One line under each activity card. Labels not listed show without a line. */
const HINTS: Record<string, string> = {
  'My week': 'Enter this week’s hours and send them',
  'My history': 'Every week you sent and where it is',
  Overtime: 'Ask for and follow overtime',
  'Approvals and tasks': 'Steps waiting for you, oldest first',
  Approvals: 'Timesheets waiting for your approval',
  'Crew timesheets': 'Enter hours for workers without a login',
  'Team overview': 'Your team’s weeks at a glance',
  Roster: 'Shifts and who works when',
  'New requisition': 'Ask for material or services',
  'All requests': 'Every purchase request and its stage',
  'Purchase orders': 'Orders issued to suppliers',
  'Stock register': 'What is in the main store',
  'Stock entry': 'Receive or adjust stock',
  'Stock ledger': 'Every stock movement',
  'Import opening stock': 'Load stock from Excel or CSV',
  Suppliers: 'Supplier list and contacts',
  Dashboard: 'Numbers and pipeline for this portal',
  'New enquiry': 'Record a customer enquiry',
  Enquiries: 'Open enquiries and follow-ups',
  Quotations: 'Quotes sent and their status',
  Pipeline: 'Deals by stage',
  'Sales orders': 'Confirmed orders',
  'Invoices and collections': 'Bills sent and money received',
  Customers: 'Customer list',
  Targets: 'Sales targets and progress',
  'New work order': 'Start a job on the shop floor',
  'All work orders': 'Every job and its progress',
  'Shop-floor board': 'Live view of the floor',
  'Daily production report': 'Today’s output, hours and issues',
  'Output log': 'Finished quantities by day',
  'Material requests': 'Ask the store for material',
  'Material received': 'Deliveries into the production store',
  'Production stock': 'What is in the production store',
  'Issue and dispatch': 'Send finished work out',
  'Trade forms': 'Checklists for your trade',
  'My tasks': 'Work waiting for you',
  'New inspection': 'Inspect incoming or finished work',
  Inspections: 'Every inspection and result',
  'Final reports': 'Reports waiting for final approval',
  'Quality dashboard': 'Pass rates and open issues',
  'My HR': 'Your leave balance and requests',
  'Leave approvals': 'Leave waiting for your decision',
  Attendance: 'Who was in, on leave or off',
  Employees: 'Everyone and their HR record',
  Reports: 'Reports for this portal',
};
const PRIMARY = /^(My week|New requisition|New enquiry|New work order|New inspection|My HR|Approvals and tasks|My tasks)$/;

export type Activity = { href: string; label: string; hint: string; badge: number; primary: boolean };
export type PortalBoard = { id: string; name: string; roleName: string; waiting: number; urgent: number; activities: Activity[] };

export async function myDashboard(tx: Tx, ctx: SessionContext) {
  const portals = (await accessiblePortals(tx, ctx)).filter((p) => portalModules[p]);
  // One after another: they share the request's transaction.
  const roles = await portalRolesFor(tx, ctx, portals);
  const badges = await queueCounts(tx, ctx, portals);
  const tasks = await inboxItems(tx, ctx);
  const unread = await unreadCount(tx, ctx);
  const names = await readRoleNames(tx, ctx.companyId);
  const work = tasks.filter((t) => t.portal !== 'Messages');
  const boards: PortalBoard[] = portals.map((p) => {
    const name = portalModules[p].manifest.name;
    const mine = work.filter((t) => t.portal === name);
    const activities = portalNavItems(p, ctx, { approvals: badges[p] }, roles[p])
      .filter((n) => n.section === 'main' && n.label !== 'Home')
      .map((n) => ({ href: n.href, label: n.label, hint: HINTS[n.label] ?? '', badge: n.badge ?? 0, primary: PRIMARY.test(n.label) }));
    return { id: p, name, roleName: portalRoleName(names, p, roles[p]) ?? companyRoleName(names, ctx.role), waiting: Math.max(badges[p] ?? 0, mine.length), urgent: mine.filter((t) => t.urgent).length, activities };
  });
  const admin = companyAdminItems(ctx, portals, roles);
  return {
    name: ctx.name.split(' ')[0],
    roleName: companyRoleName(names, ctx.role),
    boards,
    tasks: work,
    unread,
    admin: admin.length ? [...new Set(admin.map((a) => a.group))].map((g) => ({ group: g, items: admin.filter((a) => a.group === g) })) : [],
  };
}
export type MyDashboard = Awaited<ReturnType<typeof myDashboard>>;
