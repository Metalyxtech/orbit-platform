import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { getInvoice } from '@/billing/invoices';
import { InvoiceView } from '@/billing/InvoiceView';
import { PrintButton } from '@/billing/PrintButton';

export const dynamic = 'force-dynamic';

/** Company admin > Plan and billing > one invoice, ready to print or save as PDF. */
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (s.state !== 'ok' || s.ctx.role !== 'company_admin') redirect('/manage');
  const { id } = await params;
  const inv = await query((tx) => getInvoice(tx, id));
  if (!inv) notFound();
  return (
    <>
      <header className="o-top inv-noprint">
        <span className="o-crumbs">
          <Link href="/manage/company/billing">Plan and billing</Link> / <strong>Invoice {inv.doc.number}</strong>
        </span>
        <PrintButton />
      </header>
      <div className="o-page">
        <InvoiceView doc={inv.doc} />
        {inv.emailedTo.length > 0 && <p className="muted inv-noprint" style={{ fontSize: 12, margin: 0 }}>Emailed to {inv.emailedTo.join(', ')}.</p>}
      </div>
    </>
  );
}
