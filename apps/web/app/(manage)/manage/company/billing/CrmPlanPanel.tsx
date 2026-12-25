'use client';
import { Button } from '@orbit/ui';
import { planChange, sitesText, type PayCycle } from '@orbit/portal-crm/packages';
import { PlanPicker } from '@orbit/portal-crm/plan-picker';
import { money, withGst } from '@/billing/plans';
import type { CrmBilling } from '@/crm/plan';

const date = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** Plan and billing of a CRM company: choose people, property sites, and monthly or yearly. */
export function CrmPlanPanel({ crm, busy, periodEnd, trialEndsAt, ending, onPay }: { crm: CrmBilling; busy: boolean; periodEnd: string | null; trialEndsAt: string | null; ending: boolean; onPay: (v: { people: number; sites: number; cycle: PayCycle }) => void }) {
  const rupees = (n: number) => money(n, crm.currency);
  const gst = crm.currency === 'INR' ? ', with GST' : '';
  if (crm.upcoming) {
    return (
      <div className="o-panel">
        <h2 style={{ margin: 0 }}>Your plan changes on {date(crm.upcoming.from)}</h2>
        <p style={{ margin: '6px 0 0' }}>
          From then: {crm.upcoming.label}. Until then you keep {crm.people} people and {sitesText(crm.sites)}. To change it sooner, write to <a href="mailto:sales@metalyxtech.com?subject=EstateDesk%20CRM%20plan">sales@metalyxtech.com</a>.
        </p>
      </div>
    );
  }
  // Subscribed during the trial: nothing is paid yet, and the first charge is still on the last trial day.
  const firstCharge = trialEndsAt ?? (crm.cycle && crm.credit === 0 && periodEnd && new Date(periodEnd) > new Date() ? periodEnd : null);
  return (
    <div className="o-panel">
      <h2 style={{ margin: 0 }}>{crm.cycle ? 'Change your plan' : 'Choose your plan'}</h2>
      <p className="muted" style={{ fontSize: 13, margin: '6px 0 14px' }}>
        You use {crm.usedPeople} {crm.usedPeople === 1 ? 'person' : 'people'} and {crm.usedSites} property {crm.usedSites === 1 ? 'site' : 'sites'} today. Your plan includes {crm.people} people and {sitesText(crm.sites)}.
        {crm.messages && ` It also includes ${crm.messages.limit.toLocaleString('en-US')} free WhatsApp messages a month${crm.messages.hosted ? `; ${crm.messages.used.toLocaleString('en-US')} used this month` : ''}.`}
      </p>
      <PlanPicker mode="count" market={crm.market} start={{ people: crm.people, sites: [], siteCount: crm.sites ?? Math.max(crm.usedSites, 1) }} minPeople={Math.max(1, crm.usedPeople)} minSites={crm.usedSites} cycle={crm.cycle ?? 'yearly'}>
        {({ people, sites, cycle, quote: q }) => {
          const same = crm.cycle === cycle && q.people === crm.people && q.sites === crm.sites && !ending;
          const change = planChange(crm, q, cycle, crm.credit);
          const per = cycle === 'yearly' ? 'year' : 'month';
          const total = (n: number) => rupees(withGst(n, crm.currency));
          return (
            <>
              <p style={{ fontSize: 14 }}>
                {same
                  ? 'This is your plan now.'
                  : change.kind === 'blocked'
                    ? 'You have already paid for the year. To add people or sites now, choose yearly.'
                    : change.kind === 'now'
                      ? `You pay ${total(change.pay)} now${gst}. That is the price less ${rupees(crm.credit)} for the days you have not used. Your new ${per} starts today.`
                      : change.kind === 'later'
                        ? `Nothing to pay now. It starts${periodEnd ? ` on ${date(periodEnd)}` : ''}, when your paid period ends, at ${total(change.pay)} a ${per}${gst}.`
                        : firstCharge
                          ? `First payment of ${total(change.pay)}${gst} on ${date(firstCharge)}, when your free trial ends.`
                          : `You pay ${total(change.pay)} now${gst}.`}
              </p>
              <Button variant="primary" disabled={busy || same || change.kind === 'blocked'} onClick={() => onPay({ people, sites, cycle })}>
                {same ? 'Your current plan' : crm.cycle ? 'Change plan' : `Subscribe ${cycle}`}
              </Button>
            </>
          );
        }}
      </PlanPicker>
    </div>
  );
}
