'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useToast } from '@orbit/ui';
import { MARKETS, type MarketId } from '@orbit/portal-crm/market';
import type { platform } from '@orbit/portal-crm/server';
import { saveCrmOptionsAction } from './actions';

/** CRM company page > Set-up options: the client's working rules, before or for them. */
export function OptionsForm({ companyId, market, s }: { companyId: string; market: MarketId; s: platform.PlatformSettings }) {
  const M = MARKETS[market];
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [error, setError] = useState('');
  const [f, setF] = useState(s);
  const num = (k: 'discountLimit' | 'holdHours' | 'gstPct' | 'stampPct' | 'regPct' | 'graceMinutes', label: string, max: number, whole = false) => (
    <label className="o-field">
      {label}
      <input className="o-input" type="number" min={k === 'holdHours' ? 1 : 0} max={max} step={whole ? 1 : 'any'} required value={Number.isNaN(f[k]) ? '' : f[k]} onChange={(e) => setF({ ...f, [k]: e.target.valueAsNumber })} />
    </label>
  );
  const text = (k: 'legalName' | 'gstin' | 'address', label: string, max: number) => (
    <label className="o-field">
      {label}
      <input className="o-input" maxLength={max} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  const tick = (k: 'selfieRequired' | 'autoAssign', label: string, help: string) => (
    <label className="sa-check">
      <input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />
      <span>{label}<small>{help}</small></span>
    </label>
  );
  const save = () =>
    start(async () => {
      setError('');
      const r = await saveCrmOptionsAction(companyId, f);
      if (!r.ok) return setError(r.error);
      toast('Set-up options saved');
      router.refresh();
    });
  return (
    <form className="sa-form" onSubmit={(e) => (e.preventDefault(), save())}>
      <h3>Leads and selling</h3>
      {tick('autoAssign', 'Share new leads among the sales executives in turn', 'Off: new leads wait for a manager to give them out.')}
      <div className="sa-fields">{num('discountLimit', 'Discount an executive may give (%)', 25)}{num('holdHours', 'Hours a unit is held', 720, true)}</div>
      <h3>Taxes on a flat</h3>
      <div className="sa-fields">{num('gstPct', `${M.tax} (%)`, 30)}{num('stampPct', `${M.duty} (%)`, 30)}{num('regPct', 'Registration (%)', 30)}</div>
      <h3>Staff check-in</h3>
      {tick('selfieRequired', 'Ask for a selfie', 'Staff take a photo when they check in.')}
      <div className="sa-fields">
        <label className="o-field">
          Work starts at
          <input className="o-input" type="time" required value={f.workStart} onChange={(e) => setF({ ...f, workStart: e.target.value })} />
        </label>
        {num('graceMinutes', 'Minutes before it counts as late', 240, true)}
      </div>
      <h3>On the client&apos;s invoices</h3>
      <div className="sa-fields">{text('legalName', 'Company name', 200)}{text('gstin', M.taxId, 15)}{text('address', 'Address', 500)}</div>
      {error && <div className="o-banner bad" role="alert">{error}</div>}
      <button className="o-btn small primary" disabled={busy} style={{ justifySelf: 'start' }}>
        {busy ? 'Saving…' : 'Save set-up options'}
      </button>
    </form>
  );
}
