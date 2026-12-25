import type { PortalManifest } from '@orbit/core/portals';
import { CRM_ROLES } from './config';

const ALL = CRM_ROLES.map((r) => r.id);
const SELLING = ['exec', 'manager', 'admin'];
const MONEY = ['accounts', 'manager', 'admin'];

/**
 * The CRM (real estate). A product of its own: its landing page is /crm, its app is /estatedesk,
 * and everything it owns is in portals/crm and the crm_* tables.
 */
export const crmManifest: PortalManifest = {
  id: 'estatedesk',
  name: 'CRM',
  workflowKind: 'crm.discount',
  defaultWorkflowKey: 'crm.discount_single',
  nav: [
    { path: '', label: 'Dashboard', section: 'main', portalRoles: ALL },
    { path: 'leads', menu: 'Selling', label: 'Leads', section: 'main', portalRoles: SELLING },
    { path: 'units', menu: 'Selling', label: 'Units', section: 'main', portalRoles: [...SELLING, 'accounts'] },
    { path: 'calendar', menu: 'Selling', label: 'Follow-ups and visits', section: 'main', portalRoles: SELLING },
    { path: 'whatsapp', menu: 'Selling', label: 'WhatsApp', section: 'main', portalRoles: SELLING },
    { path: 'approvals', menu: 'Selling', label: 'Discount requests', section: 'main', portalRoles: SELLING, badge: 'approvals' },
    { path: 'bookings', menu: 'Money', label: 'Bookings and payments', section: 'main', portalRoles: [...MONEY, 'exec'] },
    { path: 'attendance', menu: 'Team', label: 'Check-in', section: 'main', portalRoles: ALL },
    { path: 'targets', menu: 'Team', label: 'Targets', section: 'main', portalRoles: SELLING },
    { path: 'admin/projects', label: 'Projects and price list', section: 'admin', roles: ['company_admin'] },
    { path: 'admin/connect', label: 'Connect lead sources', section: 'admin', roles: ['company_admin'] },
    { path: 'admin/settings', label: 'CRM settings', section: 'admin', roles: ['company_admin'] },
  ],
  settingsSchema: { groups: [] },
  portalRoles: CRM_ROLES,
  defaultPortalRole: (role) => (role === 'company_admin' ? 'admin' : role === 'management' ? 'manager' : 'exec'),
};
