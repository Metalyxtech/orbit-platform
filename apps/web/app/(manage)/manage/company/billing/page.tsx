import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { listInvoices, readBuyer } from '@/billing/invoices';
import { billingHistory, billingState } from '@/billing/state';
import { customCredit, customPrice, findCustomPlan } from '@/custom/plan';
import { crmBilling } from '@/crm/plan';
import { BillingClient } from './BillingClient';
import { BillingDetails } from './BillingDetails';

export const dynamic = 'force-dynamic';

/** Company admin > Plan and billing: subscription with Razorpay. */
export default async function Billing() {
  const s = await getSession();
  if (s.state !== 'ok' || s.ctx.role !== 'company_admin') redirect('/manage');
  const d = await query(async (tx, ctx) => {
    const plan = await findCustomPlan(tx, ctx.companyId);
    const state = await billingState(tx, ctx);
    return {
      state,
      crm: await crmBilling(tx, ctx.companyId, state),
      history: await billingHistory(tx, ctx),
      invoices: await listInvoices(tx, ctx),
      buyer: await readBuyer(tx, ctx.companyId),
      custom: plan?.enabled ? { label: plan.label, monthlyPrice: plan.monthlyPrice, yearlyPrice: plan.yearlyPrice, maxUsers: plan.maxUsers, credit: customCredit(plan, 'yearly'), installment: customPrice(plan, 'yearly_monthly') } : null,
    };
  });
  return (
    <>
      <header className="o-top">
        <strong>Plan and billing</strong>
      </header>
      <BillingClient
        state={d.state}
        company={s.ctx.companyName}
        custom={d.custom}
        crm={d.crm}
        history={d.history.map((h) => ({ id: h.id, type: h.type, amount: h.amount, currency: ((h.data ?? {}) as { currency?: string }).currency ?? null, ref: h.razorpayId, at: h.createdAt.toISOString() }))}
      />
      <div className="o-page" style={{ paddingTop: 0 }}>
        <BillingDetails
          currency={d.state.currency}
          invoices={d.invoices}
          buyer={{
            legalName: d.buyer?.legalName ?? s.ctx.companyName,
            address: d.buyer?.address ?? '',
            country: d.buyer?.country ?? (d.state.currency === 'INR' ? 'India' : ''),
            stateCode: d.buyer?.stateCode ?? '',
            gstin: d.buyer?.gstin ?? '',
            billingEmail: d.buyer?.billingEmail ?? '',
          }}
        />
      </div>
    </>
  );
}
