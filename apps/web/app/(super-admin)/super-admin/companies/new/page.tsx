import Link from 'next/link';
import { PACKAGES } from '@orbit/portal-crm/packages';
import { TRIAL_DAYS } from '@/billing/plans';
import { INDUSTRIES, isIndustry } from '@orbit/core';
import { PORTAL_DETAIL, portalsForIndustry } from '@/industry-portals';
import { createCompanyAction } from '../../billing-actions';
import { requireSuperAdminPage } from '../../data';
import { TIMEZONES } from '../../new-company';

export const dynamic = 'force-dynamic';

/** Super Admin > Companies > Add company: set up a client who contacted SteelConnect360. */
export default async function NewCompany({ searchParams }: { searchParams: Promise<{ error?: string; type?: string }> }) {
  await requireSuperAdminPage();
  const sp = await searchParams;
  const error = sp.error;
  // The company type decides which portals (and later plans) it gets; chosen first.
  const industry = isIndustry(sp.type) ? sp.type : 'manufacturing';
  const portals = portalsForIndustry(industry).map((m) => m.manifest);
  return (
    <>
      <header className="o-top">
        <span className="faint">
          <Link href="/super-admin">Companies</Link> /
        </span>
        <strong>Add company</strong>
      </header>
      <div className="o-page" style={{ maxWidth: 760 }}>
        <p className="muted" style={{ margin: 0 }}>
          For a client who contacted the SteelConnect360 team. The company is active straight away. Its admin signs in with the email below and lands in the Company admin portal.
        </p>
        {error && (
          <div className="o-banner bad" role="alert">
            {error}
          </div>
        )}
        <div className="o-panel">
          <div className="o-panel-head">
            <h2>Company type</h2>
          </div>
          <nav className="o-seg" aria-label="Company type">
            {INDUSTRIES.map((i) => (
              <Link key={i.id} href={`?type=${i.id}`} aria-current={industry === i.id ? 'page' : undefined} className={`o-btn small${industry === i.id ? ' primary' : ''}`}>
                {i.name}
              </Link>
            ))}
          </nav>
          <p className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}>
            {INDUSTRIES.find((i) => i.id === industry)?.detail}. It decides the portals, forms and subscription plans the company sees.
          </p>
        </div>
        <form action={createCompanyAction} className="o-stack" style={{ gap: 16 }}>
          <input type="hidden" name="industry" value={industry} />
          <div className="o-panel">
            <div className="o-panel-head">
              <h2>Company</h2>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <label className="o-field">
                Company name
                <input className="o-input" name="name" required minLength={2} maxLength={120} />
              </label>
              <label className="o-field">
                Country
                <select className="o-select" name="country" defaultValue="india">
                  <option value="india">India: pays in rupees (₹, 18% GST added)</option>
                  <option value="uk">United Kingdom: pays in pounds (£, no tax: export under LUT)</option>
                  <option value="abroad">USA and the rest of the world: pays in US dollars ($)</option>
                </select>
              </label>
              <label className="o-field">
                Time zone
                <select className="o-select" name="timezone" defaultValue="Asia/Kolkata">
                  {TIMEZONES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label className="o-field">
                Stage
                <select className="o-select" name="stage" defaultValue="live">
                  <option value="live">Live</option>
                  <option value="pilot">Pilot</option>
                  <option value="sandbox">Sandbox (test emails only)</option>
                </select>
              </label>
            </div>
          </div>

          <div className="o-panel">
            <div className="o-panel-head">
              <h2>Company admins</h2>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <label className="o-field">
                Name
                <input className="o-input" name="adminName" required minLength={2} maxLength={120} />
              </label>
              <label className="o-field">
                Email (they sign in with this)
                <input className="o-input" name="adminEmail" type="email" required maxLength={200} />
              </label>
              <label className="o-field">
                Job title
                <input className="o-input" name="adminTitle" maxLength={100} placeholder="Company admin" />
              </label>
            </div>
            <h3 style={{ fontSize: 13, margin: '16px 0 4px' }}>Second admin (optional)</h3>
            <p className="faint" style={{ fontSize: 12, margin: '0 0 8px' }}>
              Same access as the first admin. Leave blank for one admin; you can add one later on the company page.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <label className="o-field">
                Name
                <input className="o-input" name="admin2Name" minLength={2} maxLength={120} />
              </label>
              <label className="o-field">
                Email (they sign in with this)
                <input className="o-input" name="admin2Email" type="email" maxLength={200} />
              </label>
              <label className="o-field">
                Job title
                <input className="o-input" name="admin2Title" maxLength={100} placeholder="Company admin" />
              </label>
            </div>
          </div>

          <div className="o-panel">
            <div className="o-panel-head">
              <h2>Portals and subscription</h2>
            </div>
            <fieldset className="o-field" style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
              <legend style={{ marginBottom: 4 }}>Portals switched on</legend>
              {portals.map((p) => (
                <label key={p.id} className="o-row" style={{ gap: 8, fontSize: 13, color: 'var(--ink)', alignItems: 'flex-start' }}>
                  <input type="checkbox" name="portals" value={p.id} defaultChecked style={{ marginTop: 3 }} />
                  <span>
                    <strong>{p.name}</strong>
                    <span className="faint" style={{ display: 'block', fontSize: 12 }}>
                      {PORTAL_DETAIL[industry][p.id]}
                    </span>
                  </span>
                </label>
              ))}
              <label className="o-row" style={{ gap: 8, fontSize: 13, color: 'var(--ink)', marginTop: 6 }}>
                <input type="checkbox" name="customOnly" />
                Custom portal only (no Timesheet or Purchase): the admin sends their forms in Custom portals
              </label>
            </fieldset>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <label className="o-field">
                Free trial (days)
                <input className="o-input" name="trialDays" type="number" min={0} max={90} defaultValue={TRIAL_DAYS} />
              </label>
              {industry === 'realestate' ? (
                <label className="o-field">
                  CRM package
                  <select className="o-select" name="crmPackage" defaultValue="professional">
                    {PACKAGES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}: ₹{p.yearly.toLocaleString('en-IN')} a year, up to {p.users} people
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="o-field">
                  Subscription plans
                  <select className="o-select" name="showPlans" defaultValue="show">
                    <option value="show">Released: the admin sees plans and pays online</option>
                    <option value="hide">Hidden: SteelConnect360 arranges the plan</option>
                  </select>
                </label>
              )}
            </div>
            <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>
              {industry === 'realestate'
                ? 'The admin pays for the package under Plan and billing. Outside India no price is shown until you set one on the company page.'
                : 'Indian companies see prices in rupees; companies outside India see the same plans in US dollars (₹90 = $1). You can change this later on the company page.'}
            </p>
          </div>

          <div className="o-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <Link className="o-btn" href="/super-admin">
              Cancel
            </Link>
            <button className="o-btn primary" type="submit">
              Add company
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
