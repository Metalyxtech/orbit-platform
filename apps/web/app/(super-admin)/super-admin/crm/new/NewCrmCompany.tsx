'use client';
import Link from 'next/link';
import { useState, useTransition, type ReactNode } from 'react';
import { DEFAULT_PICK } from '@orbit/portal-crm/packages';
import { PlanPicker } from '@orbit/portal-crm/plan-picker';
import { createCrmCompanyAction } from '../actions';

const Section = ({ n, title, help, children }: { n: number; title: string; help?: string; children: ReactNode }) => (
  <section className="o-panel sa-form">
    <div>
      <h2 style={{ margin: 0 }}>{n}. {title}</h2>
      {help && <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>{help}</p>}
    </div>
    {children}
  </section>
);

export function NewCrmCompany({ timezones, trialDays }: { timezones: string[]; trialDays: number }) {
  const [busy, start] = useTransition();
  const [error, setError] = useState('');
  const [country, setCountry] = useState('india');
  const [zone, setZone] = useState('Asia/Kolkata');
  const [special, setSpecial] = useState(false);
  const [second, setSecond] = useState(false);
  const market = country === 'uae' ? 'uae' : 'india';
  const inr = country === 'india' || country === 'uae';
  const unit = country === 'india' ? '₹' : country === 'uae' ? 'AED' : country === 'uk' ? '£' : '$';
  const input = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, help?: string) => (
    <label className="o-field">
      {label}
      <input className="o-input" name={name} {...props} />
      {help && <small>{help}</small>}
    </label>
  );
  // Sent by hand, not as a form action: React would empty every field when something needs correcting.
  const submit = (form: HTMLFormElement) =>
    start(async () => {
      setError('');
      const r = await createCrmCompanyAction(new FormData(form));
      if (r?.error) setError(r.error);
    });
  return (
    <form className="o-stack" style={{ gap: 16 }} onSubmit={(e) => (e.preventDefault(), submit(e.currentTarget))}>
      <Section n={1} title="Company">
        <div className="sa-fields">
          {input('name', 'Company name', { required: true, minLength: 2, maxLength: 120 })}
          <label className="o-field">
            Country
            <select className="o-select" name="country" value={country} onChange={(e) => (setCountry(e.target.value), setZone(e.target.value === 'uae' ? 'Asia/Dubai' : e.target.value === 'uk' ? 'Europe/London' : 'Asia/Kolkata'))}>
              <option value="india">India, pays in rupees (₹)</option>
              <option value="uae">United Arab Emirates, pays in dirhams (AED)</option>
              <option value="uk">United Kingdom, pays in pounds (£)</option>
              <option value="abroad">USA and others, pays in US dollars ($)</option>
            </select>
          </label>
          <label className="o-field">
            Time zone
            <select className="o-select" name="timezone" value={zone} onChange={(e) => setZone(e.target.value)}>{timezones.map((t) => <option key={t}>{t}</option>)}</select>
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
      </Section>
      <Section n={2} title="Client admin" help="This person signs in first, adds the sales team and pays.">
        <div className="sa-fields">
          {input('adminName', 'Name', { required: true, minLength: 2, maxLength: 120 })}
          {input('adminEmail', 'Email', { type: 'email', required: true, maxLength: 200 }, 'They sign in with this')}
          {input('adminTitle', 'Job title', { maxLength: 100, placeholder: 'Owner' })}
        </div>
        {second ? (
          <div className="sa-fields">
            {input('admin2Name', 'Second admin', { required: true, minLength: 2, maxLength: 120 })}
            {input('admin2Email', 'Email', { type: 'email', required: true, maxLength: 200 })}
            {input('admin2Title', 'Job title', { maxLength: 100 })}
          </div>
        ) : (
          <button type="button" className="o-btn small" style={{ justifySelf: 'start' }} onClick={() => setSecond(true)}>Add a second admin</button>
        )}
      </Section>
      <Section n={3} title="Plan and price" help="Choose the size with the client. The property sites you tick are added for them.">
        <PlanPicker key={market} mode="form" market={market} start={DEFAULT_PICK} />
        {inr && (
          <label className="sa-check">
            <input type="checkbox" checked={special} onChange={(e) => setSpecial(e.target.checked)} />
            <span>We agreed a special price<small>Otherwise the client pays the listed price above, monthly or yearly.</small></span>
          </label>
        )}
        {(special || !inr) && (
          <>
            <input type="hidden" name="price" value="special" />
            <div className="sa-fields">
              {input('monthly', `Monthly price (${unit})`, { type: 'number', min: 1, step: 1, placeholder: 'Not offered' })}
              {input('yearly', `Yearly price (${unit})`, { type: 'number', min: 1, step: 1, placeholder: 'Not offered' })}
              {input('note', 'Note for your team', { maxLength: 2000 }, 'The client does not see this')}
            </div>
            {!inr && <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>The prices above are for India. You can leave both prices empty and agree them later.</p>}
          </>
        )}
        <div className="sa-fields">{input('trialDays', 'Free trial (days)', { type: 'number', min: 0, max: 90, required: true, defaultValue: trialDays })}</div>
      </Section>
      <Section n={4} title="Set-up options" help="The client can change these later in their CRM settings.">
        <label className="sa-check"><input type="checkbox" name="autoAssign" defaultChecked /><span>Share new leads among the sales executives in turn</span></label>
        <label className="sa-check"><input type="checkbox" name="selfieRequired" defaultChecked /><span>Ask staff for a selfie at check-in</span></label>
        <label className="sa-check"><input type="checkbox" name="sample" /><span>Add sample data<small>An example project with units and buyers, to show the CRM. The client removes it with one click.</small></span></label>
        <div className="sa-fields">
          {input('discountLimit', 'Discount an executive may give (%)', { type: 'number', min: 0, max: 25, step: 'any', required: true, defaultValue: 2 })}
          {input('workStart', 'Work starts at', { type: 'time', required: true, defaultValue: '09:30' })}
          {input('graceMinutes', 'Minutes before it counts as late', { type: 'number', min: 0, max: 240, required: true, defaultValue: 15 })}
        </div>
      </Section>
      {error && <div className="o-banner bad" role="alert">{error}</div>}
      <div className="o-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <Link className="o-btn" href="/super-admin/crm/companies">Cancel</Link>
        <button className="o-btn primary" disabled={busy}>{busy ? 'Adding…' : 'Add company'}</button>
      </div>
    </form>
  );
}
