import Link from 'next/link';
import { eventCurrency, type CompanyBillingSummary } from '@/billing/admin';
import { money } from '@/billing/plans';
import { extendFreePeriodAction, markPaymentsSeenAction, setCompanyBillingAction, setFreePeriodEndAction, stopFreePeriodAction } from '../../billing-actions';
import { EVENT_LABEL, STATUS_LABEL } from '../../billing-labels';
import { fmtDate } from '../../data';

/** Company page > Billing: what the client pays in, whether plans are released, and their payments. */
export function BillingPanel({ companyId, b, error, crm = false }: { companyId: string; b: CompanyBillingSummary; error?: string; crm?: boolean }) {
  const st = STATUS_LABEL[b.state.status];
  const cur = b.settings.currency;
  // Free period controls: while it runs, after it has ended, or after an unpaid checkout.
  const free = b.state.status === 'trial' || b.state.status === 'trial_ended' || b.state.status === 'pending_payment';
  const running = b.state.status === 'trial';
  // Dates for the end-date picker, as India sees them (the free period ends at the end of that day).
  const ymd = (t: number) => new Date(t + 5.5 * 36e5).toISOString().slice(0, 10);
  const today = ymd(Date.now());
  const ends = new Date(b.state.trialEndsAt);
  return (
    <div className="o-panel">
      <div className="o-panel-head">
        <h2>Billing</h2>
        <span className={`o-chip ${st.tone}`}>{st.label}</span>
        {b.newCount > 0 && <span className="o-chip ok">New payment</span>}
      </div>
      <p style={{ fontSize: 13, margin: '0 0 10px' }}>
        {b.state.planName ? (
          <>
            <strong>{b.state.planName}</strong>
            {b.price != null && ` · ${money(b.price, cur)} per ${b.per}`}
            {b.state.currentPeriodEnd && ` · ${b.state.cancelAtPeriodEnd ? 'ends' : 'renews'} ${fmtDate(new Date(b.state.currentPeriodEnd))}`}
          </>
        ) : b.state.status === 'trial' ? (
          `Free trial, ${b.state.trialDaysLeft} days left (until ${fmtDate(new Date(b.state.trialEndsAt))})`
        ) : (
          'No plan yet'
        )}
      </p>
      {free && (
        <section id="billing" className={`sa-free ${running ? 'on' : 'off'}`} aria-label="Free period">
          <div className="sa-free-head">
            <div>
              <strong>{running ? `Free period: ${b.state.trialDaysLeft} ${b.state.trialDaysLeft === 1 ? 'day' : 'days'} left` : 'Free period ended'}</strong>
              <div className="sa-free-sub">
                {running ? 'Ends' : 'Ended'} {fmtDate(ends)}.{' '}
                {running ? 'After that every page shows “subscription period ended” until a plan is active.' : 'The company sees “subscription period ended” on every page. Extending or a new end date opens it again at once.'}
              </div>
            </div>
            <span className={`o-chip ${running ? 'ok' : 'bad'}`}>{running ? 'Running' : 'Stopped'}</span>
          </div>
          {error && (
            <div className="o-banner bad" role="alert" style={{ margin: '0 0 10px' }}>
              {error}
            </div>
          )}
          <div className="sa-free-grid">
            <div>
              <span className="sa-free-label">Extend {running ? 'from the current end' : 'from today'}</span>
              <div className="o-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {[7, 14, 30, 90].map((n) => (
                  <form key={n} action={extendFreePeriodAction.bind(null, companyId, n)}>
                    <button className="o-btn small" type="submit">
                      + {n} days
                    </button>
                  </form>
                ))}
                <form action={extendFreePeriodAction.bind(null, companyId)} className="o-row" style={{ gap: 6 }}>
                  <input className="o-input" type="number" name="days" min={1} max={365} placeholder="Days" aria-label="Days to add" style={{ width: 80 }} required />
                  <button className="o-btn small primary" type="submit">
                    Extend
                  </button>
                </form>
              </div>
            </div>
            <form action={setFreePeriodEndAction.bind(null, companyId)}>
              <label className="sa-free-label" htmlFor="sa-free-end">
                Free until (end of the day)
              </label>
              <div className="o-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <input id="sa-free-end" className="o-input" type="date" name="endsOn" min={today} defaultValue={running ? ymd(ends.getTime()) : today} required style={{ width: 170 }} />
                <button className="o-btn small primary" type="submit">
                  Set end date
                </button>
              </div>
            </form>
          </div>
          {running && (
            <details className="sa-free-stop">
              <summary>Stop the free period now…</summary>
              <p>
                The company loses access at once: every page shows “subscription period ended” until they pay for a plan or you extend again. Their data is kept.
              </p>
              <form action={stopFreePeriodAction.bind(null, companyId)}>
                <button className="o-btn small danger" type="submit">
                  Stop free period now
                </button>
              </form>
            </details>
          )}
        </section>
      )}
      {!(crm && (b.state.status === 'active' || b.state.status === 'past_due')) && <form action={setCompanyBillingAction.bind(null, companyId)} className="o-stack" style={{ gap: 10 }}>
        <label className="o-field">
          Client pays in
          <select className="o-select" name="currency" defaultValue={cur}>
            <option value="INR">Indian rupees (₹), India</option>
            <option value="GBP">Pounds sterling (£), United Kingdom</option>
            {crm && <option value="AED">UAE dirhams (AED), United Arab Emirates</option>}
            <option value="USD">US dollars ($), USA and the rest of the world</option>
          </select>
          {crm && <small className="faint">Rupees and dirhams have listed prices. For others, agree one under Plan and price.</small>}
        </label>
        {!crm && <label className="o-field">
          Subscription plans
          <select className="o-select" name="showPlans" defaultValue={b.settings.showPlans ? 'show' : 'hide'}>
            <option value="show">Released: the admin sees plans and pays online</option>
            <option value="hide">Hidden: SteelConnect360 arranges the plan</option>
          </select>
        </label>}
        <button className="o-btn small primary" type="submit" style={{ alignSelf: 'flex-start' }}>
          Save billing
        </button>
      </form>}
      {b.events.length > 0 && (
        <>
          <h3 style={{ fontSize: 13, margin: '14px 0 6px' }}>Recent payments and events</h3>
          <ul className="o-stack" style={{ gap: 4, listStyle: 'none', padding: 0, margin: 0, fontSize: 12 }}>
            {b.events.slice(0, 6).map((e) => (
              <li key={e.id} className="o-row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <span>
                  {fmtDate(e.createdAt)} · {EVENT_LABEL[e.type] ?? e.type}
                </span>
                <span className="faint">{e.amount ? money(e.amount / 100, eventCurrency(e, cur)) : ''}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="o-row" style={{ gap: 8, marginTop: 10 }}>
        {b.newCount > 0 && (
          <form action={markPaymentsSeenAction.bind(null, [companyId])}>
            <button className="o-btn small" type="submit">
              Mark as seen
            </button>
          </form>
        )}
        <Link className="o-btn small" href="/super-admin/subscriptions">
          All subscriptions
        </Link>
      </div>
    </div>
  );
}
