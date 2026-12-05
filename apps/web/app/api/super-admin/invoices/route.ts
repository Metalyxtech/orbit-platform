import { desc, eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@orbit/core/next';
import { billingInvoices, companies } from '@orbit/db';
import { asSuperAdmin } from '@/activity/platform';
import { exportFormat, exportResponse } from '@/exports/file';

export const dynamic = 'force-dynamic';

// GET /api/super-admin/invoices?format=xlsx|csv: every invoice issued to every company (Super Admin only).

export async function GET(req: NextRequest) {
  const s = await getSession();
  const userId = s.state === 'ok' && s.ctx.isSuperAdmin ? s.ctx.userId : s.state === 'no_company' && s.isSuperAdmin ? s.userId : null;
  if (!userId) return NextResponse.json({ error: 'Super Admin only' }, { status: 403 });
  const rows = await asSuperAdmin(userId, (tx) =>
    tx
      .select({ number: billingInvoices.number, issuedAt: billingInvoices.issuedAt, company: companies.name, currency: billingInvoices.currency, taxable: billingInvoices.taxable, tax: billingInvoices.tax, total: billingInvoices.total, payment: billingInvoices.razorpayPaymentId, emailedTo: billingInvoices.emailedTo })
      .from(billingInvoices)
      .innerJoin(companies, eq(companies.id, billingInvoices.companyId))
      .orderBy(desc(billingInvoices.issuedAt)),
  );
  type Row = (typeof rows)[number];
  return exportResponse<Row>(
    'All invoices',
    [
      { header: 'Invoice', value: (r) => r.number, width: 18 },
      { header: 'Date', value: (r) => r.issuedAt.toISOString().slice(0, 10), width: 12 },
      { header: 'Company', value: (r) => r.company, width: 30 },
      { header: 'Currency', value: (r) => r.currency, width: 9 },
      { header: 'Before tax', value: (r) => Number(r.taxable) },
      { header: 'GST', value: (r) => Number(r.tax) },
      { header: 'Total', value: (r) => Number(r.total) },
      { header: 'Payment reference', value: (r) => r.payment, width: 24 },
      { header: 'Emailed to', value: (r) => (r.emailedTo ?? []).join(', '), width: 30 },
    ],
    rows,
    exportFormat(req.nextUrl.searchParams.get('format')),
  );
}
