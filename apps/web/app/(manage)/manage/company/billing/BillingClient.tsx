'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PolicyLinks } from '@/legal/PolicyLinks';
import { BILLING_CONTACT } from '@/legal/documents';
import { Button, Chip, ConfirmDialog, DataTable, EmptyState, useToast } from '@orbit/ui';
import { BundlePicker, CycleSwitch, SeatCalculator, seatRules, trustFor } from '@/billing/PlanCards';
import { CREW_PRICE, FREE_VIEWERS, bundleFor, crewQuote, extraCrewQuote, roundMoney, withGst, bundleName as nameOfBundle, currencyWords, cycleOf, extraSeatsQuote, money, planOf, portalName, portalsOutside, seatQuote, taxNote, type Bundle, type Cycle } from '@/billing/plans';
import type { BillingState } from '@/billing/state';
import type { CrmBilling } from '@/crm/plan';
import { CrmPlanPanel } from './CrmPlanPanel';
import { cancelPlanAction, confirmCheckoutAction, confirmCrewCheckoutAction, confirmSeatsCheckoutAction, startCheckoutAction, startCrewCheckoutAction, startCrmCheckoutAction, startCustomCheckoutAction, startSeatsCheckoutAction } from './actions';

type CustomDeal = { label: string; monthlyPrice: number | null; yearlyPrice: number | null; maxUsers: number | null; credit: number; installment: number | null };
type CustomCycle = 'monthly' | 'yearly' | 'yearly_monthly';
const CUSTOM_CYCLE: Record<CustomCycle, { label: string; per: string }> = {
  monthly: { label: 'Monthly', per: 'month' },
  yearly: { label: 'Yearly', per: 'year' },
  yearly_monthly: { label: 'Yearly, paid monthly', per: 'month for 12 months' },
};

type History = { id: string; type: string; amount: number | null; currency: string | null; ref: string | null; at: string };
type RzResponse = { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string };
declare global {
  interface Window {
    Razorpay?: new (opts: Record<string, unknown>) => { open: () => void; on: (e: string, fn: (r: { error?: { description?: string } }) => void) => void };
  }
}

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-');
const EVENT: Record<string, string> = {
  'checkout.started': 'Checkout started',
  'checkout.completed': 'Payment confirmed',
  'subscription.activated': 'Subscription active',
  'subscription.charged': 'Payment received',
  'subscription.pending': 'Payment pending (retrying)',
  'subscription.halted': 'Payments failed, subscription paused',
  'subscription.cancelled': 'Subscription cancelled',
  'subscription.cancel_requested': 'Cancellation requested',
  'subscription.completed': 'Subscription completed',
  'payment.failed': 'Payment failed',
  'seats.checkout_started': 'Extra seats: checkout started',
  'seats.added': 'Extra seats bought',
  'crew.checkout_started': 'Crew places: checkout started',
  'crew.added': 'Crew places bought',
};

function loadCheckout(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

export function BillingClient({
  state,
  company,
  history,
  custom,
  crm,
}: {
  state: BillingState;
  company: string;
  history: History[];
  custom?: CustomDeal | null;
  crm?: CrmBilling | null;
}) {
  // The suite on offer follows the company type: Production suite or Manufacturing suite.
  const companyType = state.companyType;
  const [customPick, setCustomPick] = useState<CustomCycle | null>(null);
  const router = useRouter();
  const toast = useToast();
  const [cycle, setCycle] = useState<Cycle>((state.cycle as Cycle | null) ?? 'yearly');
  const used = state.usage.portals;
  const [bundle, setBundle] = useState<Bundle>(
    (state.bundle as Bundle | null) ?? bundleFor(used),
  );
  const [pick, setPick] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = state.plan ? planOf(state.plan) : undefined;
  // Name and price of the plan the company is on (standard or its custom plan).
  const planLabel = (crm?.selfServe && !crm.upcoming && state.plan === 'custom' ? crm.label : null) ?? state.planName ?? current?.name ?? null;
  const planPrice =
    crm?.selfServe && crm.cycle && !crm.upcoming
      ? crm[crm.cycle]
    : state.price !== null
      ? state.price
      : state.plan === 'custom' && custom
      ? state.cycle === 'yearly'
        ? custom.yearlyPrice
        : (state.cycle as string) === 'yearly_monthly'
          ? custom.installment
          : custom.monthlyPrice
      : null;
  const cycleText = (state.plan === 'custom' && state.cycle && state.cycle in CUSTOM_CYCLE ? CUSTOM_CYCLE[state.cycle as CustomCycle].label : cycleOf(state.cycle ?? 'monthly').label).toLowerCase();
  // A yearly price paid monthly is a 12-month term: no cancel button.
  const term = state.plan === 'custom' && (state.cycle as string) === 'yearly_monthly';
  const paid = state.status === 'active' || state.status === 'past_due';
  const cur = state.currency;
  const m = (v: number) => money(v, cur);
  // Indian clients: 18% GST on top (charged through Razorpay). Foreign clients: no tax (export under LUT).
  const tax = cur === 'INR' ? ' + 18% GST' : '';
  // Seats to buy: at least everyone who needs one today; more leaves room to add people later.
  const [seats, setSeats] = useState(Math.max(state.billable, state.seats ?? state.billable));
  const quote = seatQuote(bundle, seats, cycle, cur);
  // Crew places (workers without a login): at least the crew the company has today.
  const [crew, setCrew] = useState(Math.max(state.crewPeople, state.crewPlaces ?? state.crewPeople));
  const crewQ = crewQuote(crew, cycle, cur);
  const total = roundMoney(quote.total + crewQ.total, cur);
  const bundleName = nameOfBundle(bundle, companyType);
  // Fewer seats or crew places than the company uses today, or nothing at all: fix the numbers first.
  const tooFew = seats < state.billable || crew < state.crewPeople || seats + crew === 0;
  const onThisPlan = paid && !state.cancelAtPeriodEnd && state.plan === `${bundle}_users` && state.cycle === cycle && state.seats === quote.seats && (state.crewPlaces ?? 0) === crewQ.crew;
  const freeViewers = Math.min(FREE_VIEWERS, state.managementPeople);
  const peopleNote = (
    <>
      {state.seatsUsed} {state.seatsUsed === 1 ? 'seat is' : 'seats are'} needed today
      {freeViewers ? ` (${freeViewers} management ${freeViewers === 1 ? 'viewer' : 'viewers'} free)` : ''}. Buy more to leave room for new people. When someone leaves, their seat
      stays yours to give to someone else.
    </>
  );
  // More seats on the current plan: charged now for the rest of the period, then with each renewal.
  const [addSeats, setAddSeats] = useState(1);
  const freeSeats = state.seats !== null ? Math.max(0, state.seats - state.seatsUsed) : 0;
  const canBuySeats = paid && state.perUser && state.seats !== null && !state.cancelAtPeriodEnd && !!state.bundle && !!state.cycle && !!state.currentPeriodEnd;
  const extra = canBuySeats
    ? extraSeatsQuote(state.bundle as Bundle, state.seats!, addSeats, state.cycle as Cycle, cur, new Date(state.currentPeriodEnd!))
    : null;
  // More crew places on the current plan, bought the same way.
  const [addCrew, setAddCrew] = useState(10);
  const freeCrew = state.crewPlaces !== null ? Math.max(0, state.crewPlaces - state.crewPeople) : 0;
  const extraCrew = canBuySeats && state.crewPlaces !== null ? extraCrewQuote(state.crewPlaces, addCrew, state.cycle as Cycle, cur, new Date(state.currentPeriodEnd!)) : null;

  function pay(b: Bundle = bundle, c: Cycle = cycle) {
    setPick(false);
    return run(() => startCheckoutAction({ bundle: b, cycle: c, seats: quote.seats, crew: crewQ.crew }), async (r) => {
      const done = await confirmCheckoutAction(r);
      if (!done.ok) return done;
      const paused = done.data.paused.length ? ` ${done.data.paused.join(' and ')} is paused; your data is kept.` : '';
      const resumed = done.data.resumed.length ? ` ${done.data.resumed.join(' and ')} is back on.` : '';
      return { ok: true as const, text: `${paused}${resumed}` };
    });
  }

  function buySeats() {
    return run(() => startSeatsCheckoutAction({ add: addSeats }), async (r) => {
      const done = await confirmSeatsCheckoutAction(r);
      return done.ok ? { ok: true as const, text: ` You now have ${(state.seats ?? 0) + done.data.seats} seats.` } : done;
    });
  }

  function buyCrew() {
    return run(() => startCrewCheckoutAction({ add: addCrew }), async (r) => {
      const done = await confirmCrewCheckoutAction(r);
      return done.ok ? { ok: true as const, text: ` You now have ${(state.crewPlaces ?? 0) + done.data.crew} crew places.` } : done;
    });
  }

  type Confirmed = { ok: true; text: string } | { ok: false; error: string };
  type Paid = { paymentId: string; subscriptionId: string; signature: string };

  /** Starts a subscription (plan, custom plan or extra seats), opens Razorpay Checkout, then confirms it. */
  async function run(start: () => ReturnType<typeof startCheckoutAction>, confirm: (r: Paid) => Promise<Confirmed> = defaultConfirm) {
    setBusy(true);
    const res = await start();
    if (!res.ok) {
      setBusy(false);
      return toast(res.error, 'bad');
    }
    if (!(await loadCheckout()) || !window.Razorpay) {
      setBusy(false);
      return toast('Could not open Razorpay. Check your connection and try again.', 'bad');
    }
    const rz = new window.Razorpay({
      key: res.data.keyId,
      subscription_id: res.data.subscriptionId,
      name: 'SteelConnect360',
      description: `${res.data.planName}, ${res.data.cycle}`,
      prefill: { name: res.data.name, email: res.data.email },
      notes: { company },
      theme: { color: '#2f5d8a' },
      modal: { ondismiss: () => setBusy(false) },
      handler: async (r: RzResponse) => {
        const done = await confirm({ paymentId: r.razorpay_payment_id, subscriptionId: r.razorpay_subscription_id, signature: r.razorpay_signature });
        setBusy(false);
        if (!done.ok) return toast(done.error, 'bad');
        // Switching from a plan already paid for: the new one starts when that period ends (no double payment).
        const starts = res.data.paidUntil ? ` It starts on ${date(res.data.paidUntil)}, when your current paid period ends.` : '';
        toast(`Paid: ${res.data.planName}. Thank you!${starts}${done.text}`);
        router.refresh();
      },
    });
    rz.on('payment.failed', (e) => {
      setBusy(false);
      toast(e.error?.description ?? 'The payment failed. Nothing was charged.', 'bad');
    });
    rz.open();
  }

  async function defaultConfirm(r: Paid): Promise<Confirmed> {
    const done = await confirmCheckoutAction(r);
    return done.ok ? { ok: true, text: '' } : done;
  }

  async function doCancel() {
    setCancel(false);
    setBusy(true);
    const res = await cancelPlanAction();
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast('Your plan will end at the end of the paid period.');
    router.refresh();
  }

  const statusChip = {
    trial: <Chip tone="steel">{state.trialDaysLeft} days left</Chip>,
    trial_ended: <Chip tone="bad">Trial ended</Chip>,
    active: <Chip tone="ok">Active</Chip>,
    past_due: <Chip tone="warn">Payment due</Chip>,
    cancelled: <Chip tone="bad">Cancelled</Chip>,
    pending_payment: <Chip tone="warn">Waiting for payment</Chip>,
  }[state.status];

  const bar = (used: number, cap: number) => (cap >= 99 ? 'All' : `${used} of ${cap}`);

  return (
    <div className="o-page">
      <div className="o-page-head">
        <div>
          <h1>Plan and billing</h1>
          <p>
            Choose the plan for {company}. Payments are handled securely by Razorpay. Billing or payment issue? Email{' '}
            <a href={`mailto:${BILLING_CONTACT}?subject=${encodeURIComponent(`SteelConnect360 billing: ${company}`)}`}>{BILLING_CONTACT}</a>.
          </p>
        </div>
      </div>

      <div className="b-current o-panel">
        <div>
          <div className="o-row" style={{ gap: 8 }}>
            <h2 style={{ margin: 0 }}>{planLabel && paid ? `${planLabel}${current ? ' plan' : ''}` : state.status === 'trial' ? 'Free trial' : 'No active plan'}</h2>
            {statusChip}
          </div>
          <p className="muted" style={{ fontSize: 13, margin: '6px 0 0' }}>
            {state.status === 'trial' && `${state.trialDaysLeft} days left, until ${date(state.trialEndsAt)}. ${crm ? `Everything for up to ${state.limits.users} people is included.` : `Every portal for up to ${state.limits.users} people is included.`} Pick a plan any time; you are charged only when the trial ends.`}
            {state.status === 'trial_ended' && 'Your free trial has ended. Choose a plan to keep adding people and portals.'}
            {state.status === 'pending_payment' && 'Checkout was started but not paid. Choose the plan again to pay.'}
            {state.status === 'active' &&
              (state.cancelAtPeriodEnd
                ? `${planLabel}, ${cycleText}. Ends on ${date(state.currentPeriodEnd)}; it will not renew.`
                : `${planLabel}, ${cycleText}${state.perUser && state.seats ? `, ${state.seats} seats` : ''}${state.crewPlaces ? `, ${state.crewPlaces} crew places` : ''}${planPrice ? `, ${m(planPrice)}${tax}` : ''}. Renews on ${date(state.currentPeriodEnd)}.`)}
            {state.status === 'past_due' && 'Razorpay could not take the last payment and is retrying. Update your payment method from the link Razorpay emailed you.'}
            {state.status === 'cancelled' && 'Your subscription has ended. Choose a plan to continue.'}
          </p>
        </div>
        <div className="b-usage">
          <div>
            <span>People</span>
            <strong>{state.perUser ? state.usage.users : bar(state.usage.users, state.limits.users)}</strong>
            {state.limits.users < 99 && <i style={{ width: `${Math.min(100, (state.usage.users / state.limits.users) * 100)}%` }} />}
          </div>
          {state.perUser && state.seats !== null && (
            <div>
              <span>Seats</span>
              <strong>
                {state.seatsUsed} of {state.seats}
              </strong>
            </div>
          )}
          {state.perUser && state.crewPlaces !== null && (state.crewPlaces > 0 || state.crewPeople > 0) && (
            <div>
              <span>Crew places</span>
              <strong>
                {state.crewPeople} of {state.crewPlaces}
              </strong>
            </div>
          )}
          <div>
            <span>Portals</span>
            <strong>{state.limits.portals.map(portalName).join(' + ')}</strong>
          </div>
        </div>
      </div>

      {canBuySeats && extra && (
        <div className="o-panel">
          <div className="o-panel-head">
            <h2>Seats</h2>
            <Chip tone={freeSeats ? 'ok' : 'warn'}>{freeSeats ? `${freeSeats} free` : 'All in use'}</Chip>
          </div>
          <p className="muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
            {state.seatsUsed} of {state.seats} seats in use{state.extraSeats ? ` (${state.extraSeats} bought later)` : ''}. Someone who leaves frees their seat for the next
            person at no extra cost. Your GM and a director (management) do not need a seat.
          </p>
          <div className="o-row" style={{ gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <label className="o-field" style={{ margin: 0 }}>
              More seats
              <input
                className="o-input"
                type="number"
                min={1}
                max={1000}
                value={addSeats}
                onChange={(e) => setAddSeats(Math.max(1, Math.min(1000, Math.floor(Number(e.target.value) || 1))))}
                style={{ width: 110 }}
              />
            </label>
            <div style={{ fontSize: 13 }}>
              <strong>
                {m(extra.dueNow)}
                {tax}
              </strong>{' '}
              now for the {extra.daysLeft} days left until {date(state.currentPeriodEnd)}, then {m(extra.perCycle)}
              {tax} per {cycleOf(state.cycle!).per} with your plan.
            </div>
            <Button variant="primary" disabled={busy} onClick={() => void buySeats()}>
              Buy {addSeats} {addSeats === 1 ? 'seat' : 'seats'}
            </Button>
          </div>
        </div>
      )}

      {canBuySeats && extraCrew && (
        <div className="o-panel">
          <div className="o-panel-head">
            <h2>Crew places</h2>
            <Chip tone={freeCrew ? 'ok' : state.crewPlaces ? 'warn' : 'grey'}>{freeCrew ? `${freeCrew} free` : state.crewPlaces ? 'All in use' : 'None yet'}</Chip>
          </div>
          <p className="muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
            {state.crewPeople} of {state.crewPlaces} crew places in use{state.extraCrew ? ` (${state.extraCrew} bought later)` : ''}. Each worker without a login needs one, at{' '}
            {m(CREW_PRICE[cur])} a month. Supervisors add them on the crew sheet and enter their hours.
          </p>
          <div className="o-row" style={{ gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <label className="o-field" style={{ margin: 0 }}>
              More crew places
              <input
                className="o-input"
                type="number"
                min={1}
                max={5000}
                value={addCrew}
                onChange={(e) => setAddCrew(Math.max(1, Math.min(5000, Math.floor(Number(e.target.value) || 1))))}
                style={{ width: 110 }}
              />
            </label>
            <div style={{ fontSize: 13 }}>
              <strong>
                {m(extraCrew.dueNow)}
                {tax}
              </strong>{' '}
              now for the {extraCrew.daysLeft} days left until {date(state.currentPeriodEnd)}, then {m(extraCrew.perCycle)}
              {tax} per {cycleOf(state.cycle!).per} with your plan.
            </div>
            <Button variant="primary" disabled={busy} onClick={() => void buyCrew()}>
              Buy {addCrew} crew {addCrew === 1 ? 'place' : 'places'}
            </Button>
          </div>
        </div>
      )}

      {crm?.selfServe ? (
        <CrmPlanPanel crm={crm} busy={busy} periodEnd={state.currentPeriodEnd} trialEndsAt={state.status === 'trial' ? state.trialEndsAt : null} ending={state.cancelAtPeriodEnd} onPay={(v) => void run(() => startCrmCheckoutAction(v))} />
      ) : custom ? (
        <div className="o-panel">
          <h2 style={{ margin: 0 }}>Your custom plan: {custom.label}</h2>
          <p className="muted" style={{ fontSize: 13, margin: '6px 0 12px' }}>
            Agreed with SteelConnect360 for {company}
            {custom.maxUsers ? `, up to ${custom.maxUsers} people` : ''}. Prices in {currencyWords(cur)} · {taxNote(cur)}.
          </p>
          {!custom.monthlyPrice && !custom.yearlyPrice ? (
            <p style={{ fontSize: 13, margin: 0 }}>SteelConnect360 will share your price shortly.</p>
          ) : (
            <div className="o-row" style={{ gap: 12, flexWrap: 'wrap' }}>
              {(['monthly', 'yearly', 'yearly_monthly'] as const).map((c) => {
                const price = c === 'yearly' ? custom.yearlyPrice : c === 'yearly_monthly' ? custom.installment : custom.monthlyPrice;
                if (!price) return null;
                const current = paid && !state.cancelAtPeriodEnd && state.plan === 'custom' && state.cycle === c;
                return (
                  <div key={c} className="o-panel" style={{ flex: '1 1 240px', margin: 0 }}>
                    <div style={{ fontSize: 13 }} className="muted">
                      {CUSTOM_CYCLE[c].label}
                    </div>
                    <div style={{ fontSize: 24, fontWeight: 700, margin: '4px 0 10px' }}>
                      {m(price)} <span style={{ fontSize: 13, fontWeight: 400 }}>/ {CUSTOM_CYCLE[c].per}</span>
                    </div>
                    {c === 'yearly_monthly' && custom.yearlyPrice && (
                      <p style={{ fontSize: 12, margin: '-4px 0 10px' }}>
                        The yearly price {m(custom.yearlyPrice)} in 12 monthly payments. A 12-month term: it cannot be cancelled before the 12th payment.
                      </p>
                    )}
                    {c === 'yearly' && custom.credit > 0 && (
                      <p style={{ fontSize: 12, margin: '-4px 0 10px' }}>
                        First payment <strong>{m(Math.max(0, price - custom.credit))}</strong> after your {m(custom.credit)} credit for the unused part of your current plan.
                      </p>
                    )}
                    <Button block variant="primary" disabled={busy || current} onClick={() => setCustomPick(c)}>
                      {current ? 'Current plan' : paid ? `Switch to ${CUSTOM_CYCLE[c].label.toLowerCase()}` : `Subscribe ${CUSTOM_CYCLE[c].label.toLowerCase()}`}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : !state.showPlans ? (
        <div className="o-panel">
          <h2 style={{ margin: 0 }}>Your plan is arranged by the SteelConnect360 team</h2>
          <p className="muted" style={{ fontSize: 13, margin: '6px 0 0' }}>
            SteelConnect360 has set up your subscription for you. To change your plan or team size, write to{' '}
            <a href="mailto:sales@metalyxtech.com?subject=SteelConnect360%20plan">sales@metalyxtech.com</a>.
          </p>
        </div>
      ) : (
        <>
      <h2 style={{ margin: '8px 0 0' }}>{paid ? 'Change plan' : 'Choose your plan'}</h2>
      <p className="muted" style={{ fontSize: 13, margin: 0 }}>
        Priced per person, in {currencyWords(cur)} · {taxNote(cur)}
      </p>
      <div className="b-steps">
        <span className="b-step">1. Portals</span>
        <BundlePicker bundle={bundle} onChange={setBundle} currency={cur} companyType={companyType} />
      </div>
      <div className="b-steps">
        <span className="b-step">2. How often to pay</span>
        <CycleSwitch cycle={cycle} onChange={setCycle} />
      </div>
      <div className="b-steps">
        <span className="b-step">3. Your people</span>
        <SeatCalculator
          bundle={bundle}
          cycle={cycle}
          currency={cur}
          companyType={companyType}
          seats={seats}
          onSeats={setSeats}
          minSeats={state.billable}
          peopleNote={peopleNote}
          crew={crew}
          onCrew={setCrew}
          minCrew={state.crewPeople}
          crewNote={
            <>
              <strong>{m(CREW_PRICE[cur])}</strong> per crew member / month, for workers without a login (their supervisor enters their hours).
              {state.crewPeople ? ` You have ${state.crewPeople} today.` : ' Leave at 0 if you have none.'}
            </>
          }
          action={
            onThisPlan ? (
              <Button block disabled>
                Current plan
              </Button>
            ) : (
              <Button block variant="primary" disabled={busy || tooFew} onClick={() => setPick(true)}>
                {paid ? `Switch to ${bundleName}` : `Subscribe: ${m(withGst(total, cur))} per ${cycleOf(cycle).per}${cur === 'INR' ? ' with GST' : ''}`}
              </Button>
            )
          }
        />
      </div>
      <ul className="b-rules">
        {seatRules(cur).map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <p className="muted" style={{ fontSize: 13, margin: 0 }}>
        Over 150 people or several companies? <a href="mailto:sales@metalyxtech.com?subject=SteelConnect360%20Enterprise">Talk to us</a> about an Enterprise price.
      </p>
      <ul className="b-trust">
        {trustFor(cur, state.trialDays).map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <p className="faint" style={{ fontSize: 12, textAlign: 'center', margin: 0 }}>
        <PolicyLinks newTab />
      </p>
        </>
      )}

      <div className="o-panel flush">
        <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
          <h2>Billing history</h2>
          {paid && !state.cancelAtPeriodEnd && !term && (
            <Button size="small" onClick={() => setCancel(true)}>
              Cancel subscription
            </Button>
          )}
        </div>
        <DataTable
          rows={history}
          rowKey={(r) => r.id}
          empty={<EmptyState title="No payments yet." />}
          columns={[
            { key: 'd', header: 'Date', render: (r) => date(r.at) },
            { key: 't', header: 'Event', render: (r) => EVENT[r.type] ?? r.type },
            { key: 'a', header: 'Amount', num: true, render: (r) => (r.amount ? money(r.amount / 100, r.currency === 'USD' || r.currency === 'GBP' || r.currency === 'AED' || r.currency === 'INR' ? r.currency : cur) : '-') },
            { key: 'r', header: 'Reference', render: (r) => <span className="faint" style={{ fontSize: 11 }}>{r.ref}</span> },
          ]}
        />
      </div>

      <ConfirmDialog
        open={pick}
        title={`${bundleName}, ${cycleOf(cycle).label.toLowerCase()}`}
        confirmLabel="Continue to payment"
        onCancel={() => setPick(false)}
        onConfirm={() => void pay()}
      >
        {m(total)}
        {tax} per {cycleOf(cycle).per}, for {quote.seats} seats{crewQ.crew ? ` and ${crewQ.crew} crew places` : ''}
        {cur === 'INR' ? `: ${m(withGst(total, cur))} with GST` : ''}. An invoice is emailed after every payment.
        {state.status === 'trial' && state.trialDaysLeft > 0
          ? ` Your ${cur === 'INR' ? 'card or UPI' : 'card'} is set up now; the first charge is on ${date(state.trialEndsAt)} when the trial ends.`
          : paid && state.currentPeriodEnd && new Date(state.currentPeriodEnd).getTime() > Date.now()
            ? ` Your current plan runs until ${date(state.currentPeriodEnd)}, which you have already paid for; the first charge for this plan is then.`
            : ' You pay now through Razorpay.'}{' '}
        Someone who leaves frees their seat for the next person; buy more seats any time. Cancel any time.
        <p className="faint" style={{ fontSize: 12, margin: '10px 0 0' }}>
          The plan renews automatically each {cycleOf(cycle).per} until you cancel. By continuing you agree to the{' '}
          <a href="/legal/terms" target="_blank" rel="noreferrer">Terms and Conditions</a> and the{' '}
          <a href="/legal/refunds" target="_blank" rel="noreferrer">Cancellation and Refund Policy</a>.
        </p>
        {portalsOutside(`${bundle}_users`, used).length > 0 && (
          <p className="o-banner hivis" style={{ margin: '10px 0 0' }}>
            This plan does not include {portalsOutside(`${bundle}_users`, used).map(portalName).join(' and ')}. It will be paused for everyone in your
            company once you subscribe. Its data is kept, and it comes back if you later choose a plan that includes it.
          </p>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!customPick}
        title={custom && customPick ? `${custom.label}, ${CUSTOM_CYCLE[customPick].label.toLowerCase()}` : ''}
        confirmLabel="Continue to payment"
        onCancel={() => setCustomPick(null)}
        onConfirm={() => {
          const c = customPick;
          setCustomPick(null);
          if (c) void run(() => startCustomCheckoutAction({ cycle: c }));
        }}
      >
        {custom && customPick && (
          <>
            {m((customPick === 'yearly' ? custom.yearlyPrice : customPick === 'yearly_monthly' ? custom.installment : custom.monthlyPrice) ?? 0)}
            {tax} per {CUSTOM_CYCLE[customPick].per}.
            {customPick === 'yearly_monthly' && ' A 12-month term: it ends by itself after the 12th payment and cannot be cancelled earlier.'}
            {customPick === 'yearly' && custom.credit > 0
              ? ` You pay ${m(Math.max(0, (custom.yearlyPrice ?? 0) - custom.credit))}${tax} now (after your ${m(custom.credit)} credit), then the full yearly price from next year. Your current plan stops today.`
              : state.status === 'trial' && state.trialDaysLeft > 0
                ? ` The first charge is on ${date(state.trialEndsAt)} when the trial ends.`
                : paid && state.currentPeriodEnd && new Date(state.currentPeriodEnd).getTime() > Date.now()
                  ? ` Your current plan runs until ${date(state.currentPeriodEnd)}, which you have already paid for; the first charge for this plan is then.`
                  : ' You pay now through Razorpay.'}{' '}
            {customPick !== 'yearly_monthly' && 'Cancel any time.'}
          </>
        )}
      </ConfirmDialog>
      <ConfirmDialog open={cancel} title="Cancel your subscription?" variant="danger" confirmLabel="Cancel at period end" cancelLabel="Keep my plan" onCancel={() => setCancel(false)} onConfirm={doCancel}>
        Your plan stays active until {date(state.currentPeriodEnd)} and will not renew. Your data stays safe; you can subscribe again any time.
      </ConfirmDialog>
    </div>
  );
}
