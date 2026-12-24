// The CRM's packages (rupees a year, GST extra). Shown on the landing page and at registration;
// registering saves the chosen one as the company's own plan, paid under Plan and billing.
// Change prices here only. Companies already registered keep the price they signed up with.

export type PackageId = 'starter' | 'professional' | 'enterprise';
export interface CrmPackage { id: PackageId; name: string; users: number; yearly: number; for: string; features: string[]; popular?: boolean }

export const PACKAGES: CrmPackage[] = [
  { id: 'starter', name: 'Starter', users: 3, yearly: 18499, for: 'A small team selling one or two projects', features: ['An owner and two executives', 'All features, unlimited leads and projects'] },
  { id: 'professional', name: 'Professional', users: 8, yearly: 36999, for: 'A sales team with a manager', features: ['Executives, a manager and accounts', 'All features, unlimited leads and projects'], popular: true },
  { id: 'enterprise', name: 'Enterprise', users: 20, yearly: 68499, for: 'Several projects and sales offices', features: ['Several sales teams, accounts and HR', 'All features, unlimited leads and projects'] },
];
export const packageOf = (id: unknown) => PACKAGES.find((p) => p.id === id);
export const planLabel = (p: CrmPackage) => `EstateDesk CRM ${p.name}`;
