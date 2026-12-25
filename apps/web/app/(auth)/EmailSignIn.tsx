'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { Icon } from '@orbit/ui';

/**
 * Work email sign-in. The browser is sent to /auth/login as a normal page visit rather than a form
 * submission: WorkOS forwards on to its own sign-in page (AuthKit), and the security policy's
 * form-action rule would otherwise block that last hop, so the button looked dead.
 */
export function EmailSignIn({ extra = '', label = 'Sign in to workspace' }: { extra?: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  // Coming back with the browser's Back button shows this page from cache: make the button usable again.
  useEffect(() => {
    const again = () => setBusy(false);
    window.addEventListener('pageshow', again);
    return () => window.removeEventListener('pageshow', again);
  }, []);
  function go(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
    setBusy(true);
    window.location.assign(`/auth/login?email=${encodeURIComponent(email)}${extra}`);
  }
  return (
    <form action="/auth/login" method="get" className="o-auth-form" onSubmit={go}>
      <label htmlFor="signin-email">Work email</label>
      <div className="o-auth-input">
        <Icon name="mail" size={16} />
        <input id="signin-email" name="email" type="email" required autoComplete="email" inputMode="email" placeholder="you@company.com" />
      </div>
      <button type="submit" className="o-btn primary block o-auth-submit" disabled={busy}>
        {busy ? 'Opening sign-in…' : label}
        <Icon name="right" size={14} />
      </button>
      <p className="o-auth-help">We will send a one-time code to your inbox, or use the sign-in your company has set up.</p>
    </form>
  );
}
