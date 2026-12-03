'use client';
import { useActionState } from 'react';
import { Icon } from '@orbit/ui';
import { registerCompanyAction, type RegisterState } from './action';

const initial: RegisterState = { status: 'idle' };

/** The "Register your company" form: contact details, then a thank-you or "already registered". */
export function RegisterCompanyForm() {
  const [state, action, pending] = useActionState(registerCompanyAction, initial);
  if (state.status === 'sent')
    return (
      <div className="o-reg-done" role="status">
        <span className="o-reg-done-ico" aria-hidden>
          <Icon name="check" size={22} />
        </span>
        <h2>Thank you, request received</h2>
        <p>
          Our team will contact you shortly to set up your company, choose your portals and create your first admin. A confirmation is on its way
          {state.email ? ` to ${state.email}` : ''}.
        </p>
        <a className="o-btn" href="/sign-in">
          Back to sign in
        </a>
      </div>
    );
  const f = state.fields ?? {};
  return (
    <form action={action} className="o-reg-form" noValidate={false}>
      <input type="text" name="hp_trap_9x" tabIndex={-1} autoComplete="new-password" className="o-hp" aria-hidden defaultValue="" />
      <label className="o-reg-field">
        Company name *
        <input name="company" required minLength={2} maxLength={120} autoComplete="organization" defaultValue={f.company} placeholder="e.g. Pradeeksha Technologies Pvt Ltd" />
      </label>
      <div className="o-reg-row">
        <label className="o-reg-field">
          Work email *
          <input name="email" type="email" required maxLength={200} autoComplete="email" defaultValue={f.email} placeholder="you@company.com" aria-invalid={state.status === 'exists'} />
        </label>
        <label className="o-reg-field">
          Phone *
          <input name="phone" type="tel" required minLength={6} maxLength={30} autoComplete="tel" defaultValue={f.phone} placeholder="+91 98765 43210" />
        </label>
      </div>
      <div className="o-reg-row">
        <label className="o-reg-field">
          Your name
          <input name="name" maxLength={80} autoComplete="name" defaultValue={f.name} placeholder="Contact person" />
        </label>
        <label className="o-reg-field">
          Team size
          <select name="size" defaultValue={f.size ?? ''}>
            <option value="">Choose</option>
            <option>1–10</option>
            <option>11–50</option>
            <option>51–200</option>
            <option>200+</option>
          </select>
        </label>
      </div>
      <label className="o-reg-field">
        What do you want to manage? (optional)
        <textarea name="message" rows={3} maxLength={600} defaultValue={f.message} placeholder="Timesheets, purchase, production, quality…" />
      </label>
      {state.status === 'exists' && (
        <div className="o-banner hivis" role="alert">
          <strong>Email already registered.</strong> {state.message} <a href="/sign-in">Sign in</a>
        </div>
      )}
      {state.status === 'error' && (
        <div className="o-banner bad" role="alert">
          {state.message}
        </div>
      )}
      <button type="submit" className="o-btn primary block o-auth-submit" disabled={pending}>
        {pending ? 'Sending…' : 'Send registration request'}
        <Icon name="right" size={14} />
      </button>
      <p className="o-auth-help">Our team checks every request and contacts you to set up your company. Already registered? <a href="/sign-in">Sign in</a></p>
    </form>
  );
}
