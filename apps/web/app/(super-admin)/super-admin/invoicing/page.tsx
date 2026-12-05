import Link from 'next/link';
import { desc, eq } from 'drizzle-orm';
import { invoiceMoney } from '@orbit/core/invoice';
import { billingInvoices, companies } from '@orbit/db';
import { DataTable, DownloadMenu, EmptyState } from '@orbit/ui';
import { asSuperAdmin } from '@/activity/platform';
import { readSeller, sellerGaps } from '@/billing/invoices';
import { requireSuperAdminPage } from '../data';
import { SellerForm } from './SellerForm';

export const dynamic = 'force-dynamic';

/** Super Admin > Invoicing: the seller details on every invoice, and the latest invoices issued. */
export default async function Invoicing() {
  const me = await requireSuperAdminPage();
  const d = await asSuperAdmin(me.userId, async (tx) => {
    const seller = await readSeller(tx);
    let recent: { id: string; number: string; issuedAt: Date; currency: string; total: number; company: string }[] = [];
    try {
      recent = await tx.transaction((sp) =>
        sp
          .select({ id: billingInvoices.id, number: billingInvoices.number, issuedAt: billingInvoices.issuedAt, currency: billingInvoices.currency, total: billingInvoices.total, company: companies.name })
          .from(billingInvoices)
          .innerJoin(companies, eq(companies.id, billingInvoices.companyId))
          .orderBy(desc(billingInvoices.issuedAt))
          .limit(50),
      );
    } catch {
      // Before migration 0043 there are no invoices yet.
    }
    return { seller, recent };
  });
  const gaps = sellerGaps(d.seller);
  const s = d.seller;
  return (
    <div className="o-page">
      <div className="o-page-head">
        <div>
          <h1>Invoicing</h1>
          <p>Every subscription payment gets a numbered invoice from {s.legalName}, emailed to the company. Indian clients: 18% GST. Foreign clients: no GST, export under LUT. The address, GSTIN and other details below print on every new invoice.</p>
        </div>
      </div>
      {gaps.length > 0 && <div className="o-banner hivis">Still to fill in: {gaps.join(', ')}. Invoices issued before then will not show them.</div>}
      <SellerForm
        initial={{
          legalName: s.legalName,
          address: s.address ?? '',
          stateCode: s.stateCode ?? '',
          gstin: s.gstin ?? '',
          pan: s.pan ?? '',
          lutArn: s.lutArn ?? '',
          sac: s.sac,
          email: s.email ?? '',
          phone: s.phone ?? '',
          website: s.website ?? '',
          numberPrefix: s.numberPrefix,
        }}
      />
      <div className="o-panel flush">
        <div className="o-panel-head" style={{ padding: '14px 16px 0' }}>
          <h2>Latest invoices</h2>
          <DownloadMenu href="/api/super-admin/invoices" label="Download all invoices" />
        </div>
        <DataTable
          rows={d.recent}
          rowKey={(r) => r.id}
          empty={<EmptyState title="No invoices yet.">They appear here as companies pay.</EmptyState>}
          columns={[
            { key: 'n', header: 'Invoice', render: (r) => <Link href={`/super-admin/invoicing/${r.id}`}>{r.number}</Link> },
            { key: 'c', header: 'Company', render: (r) => r.company },
            { key: 'd', header: 'Date', render: (r) => r.issuedAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) },
            { key: 'a', header: 'Amount', num: true, render: (r) => invoiceMoney(Number(r.total), r.currency) },
          ]}
        />
      </div>
    </div>
  );
}
