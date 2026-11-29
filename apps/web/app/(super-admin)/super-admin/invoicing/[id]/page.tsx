import Link from 'next/link';
import { notFound } from 'next/navigation';
import { asSuperAdmin } from '@/activity/platform';
import { getInvoice } from '@/billing/invoices';
import { InvoiceView } from '@/billing/InvoiceView';
import { PrintButton } from '@/billing/PrintButton';
import { requireSuperAdminPage } from '../../data';

export const dynamic = 'force-dynamic';

/** Super Admin > Invoicing > one invoice, as the company received it. */
export default async function SuperInvoice({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireSuperAdminPage();
  const { id } = await params;
  const inv = await asSuperAdmin(me.userId, (tx) => getInvoice(tx, id));
  if (!inv) notFound();
  return (
    <div className="o-page">
      <div className="o-row inv-noprint" style={{ justifyContent: 'space-between' }}>
        <Link href="/super-admin/invoicing">Back to invoicing</Link>
        <PrintButton />
      </div>
      <InvoiceView doc={inv.doc} />
      {inv.emailedTo.length > 0 && <p className="muted inv-noprint" style={{ fontSize: 12, margin: 0 }}>Emailed to {inv.emailedTo.join(', ')}.</p>}
    </div>
  );
}
