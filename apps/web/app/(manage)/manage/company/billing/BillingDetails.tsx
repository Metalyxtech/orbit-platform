'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { GST_STATES, invoiceMoney } from '@orbit/core/invoice';
import { Button, DataTable, EmptyState, Field, useToast } from '@orbit/ui';
import type { InvoiceRow } from '@/billing/invoices';
import { saveBuyerAction } from './actions';

type Buyer = { legalName: string; address: string; country: string; stateCode: string; gstin: string; billingEmail: string };

/**
 * Plan and billing > Billing details and invoices. The details are printed on every invoice; the
 * state decides CGST + SGST or IGST for Indian companies. Each payment's invoice is listed here and
 * emailed to the billing email and the company admins.
 */
export function BillingDetails({ buyer, invoices, currency }: { buyer: Buyer; invoices: InvoiceRow[]; currency: string }) {
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState<Buyer>(buyer);
  const [busy, setBusy] = useState(false);
  const india = f.country.trim().toLowerCase() === 'india';
  const changed = JSON.stringify(f) !== JSON.stringify(buyer);

  async function save() {
    setBusy(true);
    const res = await saveBuyerAction({ ...f, stateCode: india ? f.stateCode || null : null, gstin: india ? f.gstin || null : null, billingEmail: f.billingEmail || null });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast('Billing details saved. They are printed on your next invoice.');
    router.refresh();
  }

  return (
    <div className="o-half">
      <div className="o-panel">
        <div className="o-panel-head">
          <h2>Billing details for invoices</h2>
        </div>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
          Printed on every invoice from Metalyx Technologies.{' '}
          {currency === 'INR' ? 'Your state decides CGST + SGST or IGST; add your GSTIN to claim input tax credit.' : 'Foreign companies are billed without GST (export of services).'}
        </p>
        <div style={{ display: 'grid', gap: 10 }}>
          <Field label="Company legal name">
            <input className="o-input" value={f.legalName} maxLength={160} onChange={(e) => setF({ ...f, legalName: e.target.value })} autoComplete="organization" />
          </Field>
          <Field label="Billing address">
            <textarea className="o-textarea" rows={3} value={f.address} maxLength={600} onChange={(e) => setF({ ...f, address: e.target.value })} autoComplete="street-address" />
          </Field>
          <div className="o-grid2">
            <Field label="Country">
              <input className="o-input" value={f.country} maxLength={60} onChange={(e) => setF({ ...f, country: e.target.value })} autoComplete="country-name" />
            </Field>
            {india && (
              <Field label="State">
                <select className="o-select" value={f.stateCode} onChange={(e) => setF({ ...f, stateCode: e.target.value })}>
                  <option value="">Choose…</option>
                  {GST_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          {india && (
            <Field label="GSTIN (optional)" help="15 characters, for example 32ABCDE1234F1Z5.">
              <input className="o-input" value={f.gstin} maxLength={15} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} style={{ textTransform: 'uppercase' }} />
            </Field>
          )}
          <Field label="Billing email (optional)" help="Invoices go here and to every company admin.">
            <input className="o-input" type="email" value={f.billingEmail} maxLength={200} onChange={(e) => setF({ ...f, billingEmail: e.target.value })} autoComplete="email" />
          </Field>
          <div>
            <Button variant="primary" disabled={busy || !changed} onClick={() => void save()}>
              {changed ? 'Save billing details' : 'Saved'}
            </Button>
          </div>
        </div>
      </div>
      <div className="o-panel flush">
        <div className="o-panel-head" style={{ padding: '14px 16px 0' }}>
          <h2>Invoices</h2>
        </div>
        <DataTable
          rows={invoices}
          rowKey={(r) => r.id}
          empty={<EmptyState title="No invoices yet.">An invoice is created and emailed after every payment.</EmptyState>}
          columns={[
            { key: 'n', header: 'Invoice', render: (r) => <Link href={`/manage/company/billing/invoices/${r.id}`}>{r.number}</Link> },
            { key: 'd', header: 'Date', render: (r) => new Date(r.issuedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) },
            { key: 'a', header: 'Amount', num: true, render: (r) => invoiceMoney(r.total, r.currency) },
            { key: 'v', header: '', render: (r) => <Link className="o-btn small" href={`/manage/company/billing/invoices/${r.id}`}>View</Link> },
          ]}
        />
      </div>
    </div>
  );
}
