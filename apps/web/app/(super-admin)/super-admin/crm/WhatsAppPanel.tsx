'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { useToast } from '@orbit/ui';
import type { platform } from '@orbit/portal-crm/server';
import { connectCrmWhatsAppAction, disconnectCrmWhatsAppAction, saveCrmCreditsAction } from './actions';

const n = (v: number) => v.toLocaleString('en-IN');

/** CRM company page > WhatsApp: the number SteelConnect360 runs for the client, and its messages a month. */
export function WhatsAppPanel({ companyId, w }: { companyId: string; w: platform.PlatformWhatsApp }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  const [credits, setCredits] = useState(w.agreed === null ? '' : String(w.agreed));
  const [f, setF] = useState({ phoneId: '', token: '', appSecret: '' });
  const run = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return toast(r.error, 'bad');
      toast(done);
      after?.();
      router.refresh();
    });
  return (
    <div className="sa-form">
      {w.hosted ? (
        <p className="sa-price">
          <strong>{n(w.used)}</strong> of {n(w.limit)} messages used this month
        </p>
      ) : (
        <p style={{ margin: 0, fontSize: 13 }}>{w.connected ? 'The client connected their own Meta account. Meta bills them, so there is no limit here.' : `The plan includes ${n(w.limit)} messages a month. They start once you connect a number for the client.`}</p>
      )}
      <form className="o-row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }} onSubmit={(e) => (e.preventDefault(), run(() => saveCrmCreditsAction(companyId, credits.trim() === '' ? null : Number(credits)), 'Messages a month saved'))}>
        <label className="o-field" style={{ flex: '1 1 160px' }}>
          Messages a month
          <input className="o-input" type="number" min={0} max={1000000} step={1} value={credits} placeholder={`${w.plan} (from the plan)`} onChange={(e) => setCredits(e.target.value)} />
        </label>
        <button className="o-btn small" disabled={busy}>Save</button>
      </form>
      {w.hosted ? (
        <div className="o-row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span className="muted" style={{ fontSize: 12.5 }}>Phone number ID {w.phoneId}</span>
          <button type="button" className="o-btn small danger" disabled={busy} onClick={() => run(() => disconnectCrmWhatsAppAction(companyId), 'Disconnected')}>Disconnect</button>
        </div>
      ) : (
        !w.connected && (
          <details>
            <summary>Connect a number for them</summary>
            <form className="sa-form" style={{ marginTop: 10 }} onSubmit={(e) => (e.preventDefault(), run(() => connectCrmWhatsAppAction(companyId, f), 'WhatsApp connected', () => setF({ phoneId: '', token: '', appSecret: '' })))}>
              <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>Add the client&apos;s number in SteelConnect360&apos;s Meta account, which pays for the messages. The steps are in docs/CRM_SETUP.md.</p>
              <label className="o-field">Callback address<input className="o-input" readOnly value={`${origin}/api/crm/whatsapp/${companyId}`} onFocus={(e) => e.target.select()} /></label>
              <label className="o-field">Verify token<input className="o-input" readOnly value={w.verifyToken} onFocus={(e) => e.target.select()} /></label>
              <label className="o-field">Phone number ID<input className="o-input" inputMode="numeric" required value={f.phoneId} onChange={(e) => setF({ ...f, phoneId: e.target.value })} /></label>
              <label className="o-field">Access token<input className="o-input" type="password" autoComplete="off" required value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} /></label>
              <label className="o-field">App secret<input className="o-input" type="password" autoComplete="off" required value={f.appSecret} onChange={(e) => setF({ ...f, appSecret: e.target.value })} /></label>
              <button className="o-btn small primary" disabled={busy} style={{ justifySelf: 'start' }}>Connect</button>
            </form>
          </details>
        )
      )}
    </div>
  );
}
