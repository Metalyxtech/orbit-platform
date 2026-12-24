'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { MarketId } from '@orbit/portal-crm/market';
import { useToast } from '@orbit/ui';
import { sitesIn, sitesText } from '@orbit/portal-crm/packages';
import { addCrmSiteAction, loadCrmSampleAction } from './actions';

/** CRM company page: add a property site for the client. */
export function AddSite({ companyId, market, have, limit }: { companyId: string; market: MarketId; have: string[]; limit: number | null }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [site, setSite] = useState('');
  const [name, setName] = useState('');
  if (limit !== null && have.length >= limit) return <p className="muted" style={{ margin: 0 }}>The plan includes {sitesText(limit)}. Give more under Plan and price.</p>;
  const add = () =>
    start(async () => {
      const r = await addCrmSiteAction(companyId, { site, name: site === 'other' ? name : undefined });
      if (!r.ok) return toast(r.error, 'bad');
      setSite('');
      setName('');
      toast('Property site added');
      router.refresh();
    });
  return (
    <form className="o-row" style={{ gap: 8, flexWrap: 'wrap' }} onSubmit={(e) => (e.preventDefault(), add())}>
      <select className="o-select" aria-label="Property site" required value={site} onChange={(e) => setSite(e.target.value)} style={{ width: 'auto' }}>
        <option value="">Choose a site</option>
        {sitesIn(market).filter((s) => !have.includes(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        <option value="other">Another site</option>
      </select>
      {site === 'other' && <input className="o-input" aria-label="Name of the site" placeholder="Name of the site" required minLength={2} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} style={{ width: 180 }} />}
      <button className="o-btn small" disabled={busy}>Add site</button>
    </form>
  );
}

export function SampleButton({ companyId }: { companyId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  return (
    <button type="button" className="o-btn small" disabled={busy} onClick={() => start(async () => { const r = await loadCrmSampleAction(companyId); toast(r.ok ? 'Sample data added' : r.error, r.ok ? undefined : 'bad'); router.refresh(); })}>
      Add sample data
    </button>
  );
}
