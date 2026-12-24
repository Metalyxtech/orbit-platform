import type { Tx } from '@orbit/db';
import { packageOf, PACKAGES, planLabel } from '@orbit/portal-crm/packages';
import { saveBillingSettings } from '@/billing/admin';
import type { Currency } from '@/billing/plans';
import { saveCustomPlan } from '@/custom/plan';

/**
 * A CRM company's subscription: the package it chose, saved as its own plan and paid under Plan and
 * billing like any custom plan. The manufacturing plans stay hidden. Prices are in rupees; for a
 * company outside India SteelConnect360 sets the price on the company page.
 */
export async function startCrmPlan(tx: Tx, companyId: string, o: { currency: Currency; trialDays: number; pkg?: string }) {
  const p = packageOf(o.pkg) ?? PACKAGES.find((x) => x.popular)!;
  await saveBillingSettings(tx, companyId, { currency: o.currency, showPlans: false, trialDays: o.trialDays });
  await saveCustomPlan(tx, companyId, { enabled: true, label: planLabel(p), monthlyPrice: null, yearlyPrice: o.currency === 'INR' ? p.yearly : null, maxUsers: p.users });
}
