'use client';
import { useActionState } from 'react';
import { enquireAction } from './action';

export function EnquiryForm({ companyId, company, projects }: { companyId: string; company: string; projects: string[] }) {
  const [state, action, busy] = useActionState(enquireAction.bind(null, companyId), null);
  if (state?.ok)
    return (
      <div className="picked" role="status">
        Thank you. Someone from {company} will call you soon.
      </div>
    );
  return (
    <form action={action}>
      <label className="trap" aria-hidden>
        Website
        <input name="website" tabIndex={-1} autoComplete="off" />
      </label>
      <label>
        Your name
        <input name="name" required minLength={2} maxLength={120} autoComplete="name" />
      </label>
      <label>
        Mobile number
        <input name="phone" type="tel" inputMode="tel" required minLength={8} maxLength={40} autoComplete="tel" />
      </label>
      {projects.length > 0 && (
        <label>
          Project
          <select name="project" defaultValue="">
            <option value="">Not sure yet</option>
            {projects.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        What are you looking for? (optional)
        <textarea name="requirement" rows={3} maxLength={500} placeholder="2BHK, high floor, ready by next year" />
      </label>
      {state?.error && (
        <p className="err" role="alert">
          {state.error}
        </p>
      )}
      <button className="btn main" type="submit" disabled={busy}>
        {busy ? 'Sending…' : 'Ask for a call'}
      </button>
      <p>Your details go only to {company}, who will call or message you about this enquiry.</p>
    </form>
  );
}
