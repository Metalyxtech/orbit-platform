'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { GST_STATES } from '@orbit/core/invoice';
import { Button, Field, useToast } from '@orbit/ui';
import { saveSellerAction } from './actions';

export type SellerFields = {
  legalName: string;
  address: string;
  stateCode: string;
  gstin: string;
  pan: string;
  lutArn: string;
  sac: string;
  email: string;
  phone: string;
  website: string;
  numberPrefix: string;
};

/** The seller block of every invoice: who Metalyx Technologies is, its GSTIN and its LUT for exports. */
export function SellerForm({ initial }: { initial: SellerFields }) {
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof SellerFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const changed = JSON.stringify(f) !== JSON.stringify(initial);
  async function save() {
    setBusy(true);
    const res = await saveSellerAction({ ...f, gstin: f.gstin || null, pan: f.pan || null, lutArn: f.lutArn || null, phone: f.phone || null, website: f.website || null });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast('Invoice details saved. New invoices use them from now on.');
    router.refresh();
  }
  return (
    <div className="o-panel">
      <div className="o-panel-head">
        <h2>Invoice details (seller)</h2>
      </div>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        Printed at the top of every subscription invoice. Invoices already issued keep the details they were issued with.
      </p>
      <div style={{ display: 'grid', gap: 10 }}>
        <div className="o-grid2">
          <Field label="Legal name">
            <input className="o-input" value={f.legalName} onChange={set('legalName')} maxLength={160} />
          </Field>
          <Field label="Invoice number prefix" help={`Numbers look like ${f.numberPrefix || 'MX'}/26-27/00001.`}>
            <input className="o-input" value={f.numberPrefix} onChange={set('numberPrefix')} maxLength={5} style={{ textTransform: 'uppercase' }} />
          </Field>
        </div>
        <Field label="Registered address">
          <textarea className="o-textarea" rows={3} value={f.address} onChange={set('address')} maxLength={600} />
        </Field>
        <div className="o-grid2">
          <Field label="State">
            <select className="o-select" value={f.stateCode} onChange={set('stateCode')}>
              <option value="">Choose…</option>
              {GST_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </Field>
          <Field label="GSTIN" help="Indian clients are charged 18% GST: CGST + SGST in your state, IGST elsewhere.">
            <input className="o-input" value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} maxLength={15} />
          </Field>
          <Field label="PAN (optional)">
            <input className="o-input" value={f.pan} onChange={(e) => setF({ ...f, pan: e.target.value.toUpperCase() })} maxLength={10} />
          </Field>
          <Field label="LUT reference (ARN)" help="Printed on invoices to foreign clients: export without payment of IGST.">
            <input className="o-input" value={f.lutArn} onChange={set('lutArn')} maxLength={40} />
          </Field>
          <Field label="SAC code" help="998314: IT design and development services.">
            <input className="o-input" value={f.sac} onChange={set('sac')} maxLength={6} inputMode="numeric" />
          </Field>
          <Field label="Billing email">
            <input className="o-input" type="email" value={f.email} onChange={set('email')} maxLength={200} />
          </Field>
          <Field label="Phone (optional)">
            <input className="o-input" value={f.phone} onChange={set('phone')} maxLength={30} inputMode="tel" />
          </Field>
          <Field label="Website (optional)">
            <input className="o-input" value={f.website} onChange={set('website')} maxLength={120} />
          </Field>
        </div>
        <div>
          <Button variant="primary" disabled={busy || !changed} onClick={() => void save()}>
            {changed ? 'Save invoice details' : 'Saved'}
          </Button>
        </div>
      </div>
    </div>
  );
}
