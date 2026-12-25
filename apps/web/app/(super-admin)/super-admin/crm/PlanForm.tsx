'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useToast } from '@orbit/ui';
import { MAX_PEOPLE, MAX_SITES, quote, quoteName, sitesText } from '@orbit/portal-crm/packages';
import { currencySymbol, money } from '@/billing/plans';
import type { CrmPlanForAdmin } from '@/crm/admin';
import { saveCrmPlanAction } from './actions';

const num = (v: string) => (v.trim() === '' ? null : Number(v));

/** CRM company page > Plan and price: how many people and property sites, at the listed or an agreed price. */
export function PlanForm({ companyId, p }: { companyId: string; p: CrmPlanForAdmin }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [error, setError] = useState('');
  const inr = p.listMarket !== null;
  const [f, setF] = useState({ people: String(p.people), sites: String(p.sites ?? Math.max(p.usedSites, 3)), all: p.sites === null, special: !p.listed, monthly: String(p.monthly ?? ''), yearly: String(p.yearly ?? ''), note: p.note });
  const set = (v: Partial<typeof f>) => setF({ ...f, ...v });
  const q = quote(Number(f.people), f.all ? null : Number(f.sites), p.listMarket ?? 'india');
  const unit = currencySymbol(p.currency);
  if (p.upcoming)
    return (
      <p style={{ margin: 0 }}>
        The client booked a change: {p.upcoming.label}, from {p.upcoming.from.slice(0, 10)}. You can change the plan after that day. Until then it includes {p.people} people and {sitesText(p.sites)}.
      </p>
    );
  const save = () =>
    start(async () => {
      setError('');
      const r = await saveCrmPlanAction(companyId, { people: Number(f.people), sites: f.all ? null : Number(f.sites), price: f.special ? 'special' : 'list', monthly: num(f.monthly), yearly: num(f.yearly), note: f.note });
      if (!r.ok) return setError(r.error);
      toast('Plan saved');
      router.refresh();
    });
  return (
    <form className="sa-form" onSubmit={(e) => (e.preventDefault(), save())}>
      <div className="sa-fields">
        <label className="o-field">
          People
          <input className="o-input" type="number" min={Math.max(1, p.usedPeople)} max={MAX_PEOPLE} required value={f.people} onChange={(e) => set({ people: e.target.value })} />
          <small>{p.usedPeople} in use</small>
        </label>
        <label className="o-field">
          Property sites
          <input className="o-input" type="number" min={p.usedSites} max={MAX_SITES} required disabled={f.all} value={f.all ? '' : f.sites} placeholder="All" onChange={(e) => set({ sites: e.target.value })} />
          <small>{p.usedSites} in use</small>
        </label>
      </div>
      <label className="sa-check">
        <input type="checkbox" checked={f.all} onChange={(e) => set({ all: e.target.checked })} />
        <span>All property sites</span>
      </label>
      {inr && (
        <div className="o-seg" role="group" aria-label="Price" style={{ justifySelf: 'start' }}>
          <button type="button" aria-pressed={!f.special} onClick={() => set({ special: false })}>Listed price</button>
          <button type="button" aria-pressed={f.special} onClick={() => set({ special: true })}>Special price</button>
        </div>
      )}
      {inr && !f.special ? (
        <p className="sa-price">
          <strong>{money(q.monthly, p.currency)}</strong> a month or <strong>{money(q.yearly, p.currency)}</strong> a year{p.currency === 'INR' && ' + GST'}
          <br />
          {quoteName(q)}. Includes {q.people} people, {sitesText(q.sites)} and {q.credits.toLocaleString('en-US')} WhatsApp messages a month. The client can change this plan themselves.
        </p>
      ) : (
        <>
          <div className="sa-fields">
            <label className="o-field">
              Monthly price ({unit})
              <input className="o-input" type="number" min={1} step={1} value={f.monthly} placeholder="Not offered" onChange={(e) => set({ monthly: e.target.value })} />
            </label>
            <label className="o-field">
              Yearly price ({unit})
              <input className="o-input" type="number" min={1} step={1} value={f.yearly} placeholder="Not offered" onChange={(e) => set({ yearly: e.target.value })} />
            </label>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
            {inr ? `Listed price for this size: ${money(q.monthly, p.currency)} a month or ${money(q.yearly, p.currency)} a year.${p.currency === 'INR' ? ' GST is added to both.' : ''}` : 'No tax is added. Leave both empty until a price is agreed.'} At a special price the client asks you for changes.
          </p>
        </>
      )}
      {p.subscribed && <p className="crm-warn" style={{ margin: 0 }}>This client is already subscribed. More people and sites count at once, but Razorpay keeps charging the old amount until they subscribe again.</p>}
      <label className="o-field">
        Note for your team
        <textarea className="o-input" rows={2} maxLength={2000} value={f.note} onChange={(e) => set({ note: e.target.value })} />
        <small>The client does not see this.</small>
      </label>
      {error && <div className="o-banner bad" role="alert">{error}</div>}
      <button className="o-btn small primary" disabled={busy} style={{ justifySelf: 'start' }}>
        {busy ? 'Saving…' : 'Save plan'}
      </button>
    </form>
  );
}
