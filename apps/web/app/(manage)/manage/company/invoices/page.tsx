import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { invoiceMoney } from '@orbit/core/invoice';
import { DataTable, DownloadMenu, EmptyState } from '@orbit/ui';
import { invoiceHistory } from '@/billing/invoices';

export const dynamic = 'force-dynamic';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** Company admin > Invoices: every SteelConnect360 invoice the company has had, with totals and downloads. */
export default async function CompanyInvoices() {
  const s = await getSession();
  if (s.state !== 'ok' || s.ctx.role !== 'company_admin') redirect('/manage');
  const rows = await query((tx, ctx) => invoiceHistory(tx, ctx));
  // Totals per currency: a company normally pays in one, but never add rupees to dollars.
  const totals = new Map<string, { taxable: number; tax: number; total: number; count: number }>();
  for (const r of rows) {
    const t = totals.get(r.currency) ?? { taxable: 0, tax: 0, total: 0, count: 0 };
    t.taxable += r.taxable;
    t.tax += r.tax;
    t.total += r.total;
    t.count += 1;
    totals.set(r.currency, t);
  }
  return (
    <>
      <header className="o-top">
        <strong>Invoices</strong>
        <span style={{ marginLeft: 'auto' }}>
          <DownloadMenu kind="company-invoices" />
        </span>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>Invoice history</h1>
            <p>Every invoice SteelConnect360 has issued to {s.ctx.companyName}. Open one to print or save it as PDF. Billing details are changed in Plan and billing.</p>
          </div>
        </div>
        {[...totals.entries()].map(([cur, t]) => (
          <div key={cur} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, marginBottom: 16 }}>
            <div className="o-panel">
              <div className="o-muted">Invoices</div>
              <strong style={{ fontSize: 22 }}>{t.count}</strong>
            </div>
            <div className="o-panel">
              <div className="o-muted">Before tax</div>
              <strong style={{ fontSize: 22 }}>{invoiceMoney(t.taxable, cur)}</strong>
            </div>
            <div className="o-panel">
              <div className="o-muted">{cur === 'INR' ? 'GST' : 'Tax'}</div>
              <strong style={{ fontSize: 22 }}>{invoiceMoney(t.tax, cur)}</strong>
            </div>
            <div className="o-panel">
              <div className="o-muted">Total paid</div>
              <strong style={{ fontSize: 22 }}>{invoiceMoney(t.total, cur)}</strong>
            </div>
          </div>
        ))}
        <div className="o-panel flush">
          <DataTable
            rows={rows}
            rowKey={(r) => r.id}
            empty={<EmptyState title="No invoices yet.">An invoice is issued and emailed each time a subscription payment goes through.</EmptyState>}
            columns={[
              { key: 'n', header: 'Invoice', render: (r) => <Link href={`/manage/company/billing/invoices/${r.id}`}>{r.number}</Link> },
              { key: 'd', header: 'Date', render: (r) => day(r.issuedAt) },
              { key: 'p', header: 'Period', render: (r) => r.period || '-' },
              { key: 'x', header: 'Tax', render: (r) => r.taxLabel },
              { key: 'b', header: 'Before tax', num: true, render: (r) => invoiceMoney(r.taxable, r.currency) },
              { key: 'g', header: 'Tax', num: true, render: (r) => invoiceMoney(r.tax, r.currency) },
              { key: 't', header: 'Total', num: true, render: (r) => <strong>{invoiceMoney(r.total, r.currency)}</strong> },
              { key: 'o', header: '', render: (r) => <Link href={`/manage/company/billing/invoices/${r.id}`}>View / PDF</Link> },
            ]}
          />
        </div>
      </div>
    </>
  );
}
