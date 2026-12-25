import { and, eq } from 'drizzle-orm';
import { companyIndustry } from '@orbit/core';
import { getDb } from '@orbit/core/next';
import { companyPortals, memberships, users, withTenant, type Tx } from '@orbit/db';
import { platform } from '@orbit/portal-crm/server';
import { companyBillingSummary } from '@/billing/admin';
import { crmPlanForAdmin } from '@/crm/admin';
import { companyRequests } from '@/custom/requests';
import { loadCompanies } from '../data';

// Super Admin > CRM: the companies that use EstateDesk CRM, and how far each one is.

/** Which of these companies are CRM clients. */
export async function crmCompanyIds(ids: string[], userId: string) {
  const db = await getDb();
  const is = await Promise.all(ids.map((companyId) => withTenant(db, { companyId, userId }, (tx) => companyIndustry(tx, companyId))));
  return new Set(ids.filter((_, i) => is[i] === 'realestate'));
}

type Company = Awaited<ReturnType<typeof loadCompanies>>[number];
export interface Step { id: string; label: string; done: boolean; help: string }

async function load(tx: Tx, c: Company) {
  // One after another: savepoints on the same transaction must not interleave.
  const people = await tx.select({ id: memberships.id, role: memberships.role, status: memberships.status, login: users.workosUserId }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.companyId, c.id));
  const billing = await companyBillingSummary(tx, c.id);
  const plan = await crmPlanForAdmin(tx, c.id);
  const usage = await platform.platformUsage(tx, c.id);
  const [on] = await tx.select({ enabled: companyPortals.enabled }).from(companyPortals).where(and(eq(companyPortals.companyId, c.id), eq(companyPortals.portal, 'estatedesk')));
  const requests = (await tx.transaction((sp) => companyRequests(sp as unknown as Tx, c.id)).catch(() => [])).filter((r) => r.status !== 'ready' && r.status !== 'declined');
  const active = people.filter((p) => p.status === 'active');
  const priced = plan.monthly !== null || plan.yearly !== null;
  // An invited admin's account is linked when they first sign in.
  const signedIn = active.some((p) => p.role === 'company_admin' && !p.login.startsWith('invited|'));
  const steps: Step[] = [
    { id: 'approve', label: 'Approve the company', done: c.status !== 'pending', help: 'Check who they are, then approve. The free trial starts that day.' },
    { id: 'price', label: 'Set the plan and price', done: priced, help: 'No price yet. Agree one and enter it under Plan and price.' },
    { id: 'live', label: 'Move to Live', done: c.stage !== 'sandbox', help: 'In Sandbox, emails go only to test addresses. Change it under Stage.' },
    { id: 'signin', label: 'Client admin signs in', done: signedIn, help: 'Send them the sign-in address: /crm. They use the email you entered.' },
    { id: 'project', label: 'Add the first project and units', done: usage.projects > 0, help: 'They can type the units or make them tower by tower.' },
    { id: 'team', label: 'Add the sales team', done: active.length > 1, help: 'Add each person and give them a CRM role.' },
    { id: 'leads', label: 'Get the first real lead', done: usage.leads > 0, help: 'Connect a property site, their website, or import a file.' },
    { id: 'paid', label: 'Start the subscription', done: plan.subscribed, help: 'The client subscribes under Plan and billing.' },
  ];
  return { company: c, on: on?.enabled ?? false, people: active.length, waiting: people.filter((p) => p.status === 'pending').length, billing, plan, usage, requests, steps };
}
export type CrmClient = Awaited<ReturnType<typeof load>>;

export async function loadCrmClient(c: Company, userId: string) {
  return withTenant(await getDb(), { companyId: c.id, userId }, (tx) => load(tx, c));
}
export async function loadCrmClients(userId: string) {
  const all = await loadCompanies();
  const crm = await crmCompanyIds(all.map((c) => c.id), userId);
  const rows = await Promise.all(all.filter((c) => crm.has(c.id)).map((c) => loadCrmClient(c, userId)));
  return rows.sort((a, b) => Number(b.company.status === 'pending') - Number(a.company.status === 'pending') || a.company.name.localeCompare(b.company.name));
}

const DAY = 864e5;
/** What needs SteelConnect360 for one client, most urgent first. */
export function attention(r: CrmClient, now = Date.now()): string[] {
  const c = r.company;
  if (c.status === 'pending') return ['Waiting for your approval'];
  if (c.status === 'suspended') return [];
  const out: string[] = [];
  const b = r.billing.state;
  if (b.status === 'past_due') out.push('Payment failed');
  if (b.status === 'trial_ended') out.push('Free trial ended without a subscription');
  if (b.status === 'cancelled') out.push('Subscription cancelled');
  if (b.status === 'trial' && b.trialDaysLeft <= 2) out.push(`Free trial ends in ${b.trialDaysLeft} ${b.trialDaysLeft === 1 ? 'day' : 'days'}`);
  if (r.requests.length) out.push(r.requests.length === 1 ? 'Asked for something extra' : `Asked for ${r.requests.length} extras`);
  if (r.plan.monthly === null && r.plan.yearly === null) out.push('No price agreed yet');
  for (const s of r.usage.sites) if (s.attention) out.push(`${s.name}: ${s.label.toLowerCase()}`);
  if (b.usable && !r.usage.leads && now - c.createdAt.getTime() > 7 * DAY) out.push('No lead yet after a week');
  return out;
}
export const doneSteps = (r: CrmClient) => r.steps.filter((s) => s.done).length;
