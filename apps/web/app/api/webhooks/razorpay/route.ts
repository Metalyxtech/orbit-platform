import { NextResponse, type NextRequest } from 'next/server';
import { publishNow, type PlatformEvent } from '@orbit/core';
import { getDb, isDemoCompany } from '@orbit/core/next';
import { billingEvents, companies, withTenant } from '@orbit/db';
import { eq } from 'drizzle-orm';
import { applyCrewAddonEvent, applySeatAddonEvent } from '@/billing/extra-seats';
import { issueInvoice } from '@/billing/invoices';
import { adoptPaidCheckout, applyRazorpay } from '@/billing/state';
import { pendingCheckout } from '@/billing/switch';
import { inTestMode, webhookMode, type RzSubscription } from '@/billing/razorpay';

export const dynamic = 'force-dynamic';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Razorpay webhook (subscription.* and payment events). Configure in the Razorpay dashboard:
 * URL <app>/api/webhooks/razorpay, secret = SSM /orbit/<stage>/app/razorpayWebhookSecret.
 */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  const mode = await webhookMode(raw, req.headers.get('x-razorpay-signature'));
  if (!mode) return NextResponse.json({ ok: false }, { status: 401 });
  // Test-mode events (demo space) run with the test keys, and only ever for the demo company.
  return mode === 'test' ? inTestMode(() => handle(raw, true)) : handle(raw, false);
}

async function handle(raw: string, test: boolean) {
  const evt = JSON.parse(raw) as {
    event: string;
    payload: { subscription?: { entity: RzSubscription }; payment?: { entity: { id: string; amount: number; currency?: string; status: string; created_at?: number } } };
  };
  const sub = evt.payload.subscription?.entity;
  const companyId = sub?.notes?.company_id;
  if (!sub || !companyId || !UUID.test(companyId)) return NextResponse.json({ ok: true, ignored: true });
  const db = await getDb();
  const scope = { companyId, userId: SYSTEM_USER };
  if (test) {
    const [c] = await withTenant(db, scope, (tx) => tx.select({ slug: companies.slug }).from(companies).where(eq(companies.id, companyId)));
    if (!c || !isDemoCompany(c.slug)) return NextResponse.json({ ok: true, ignored: true });
  }
  let invoiceEvent: PlatformEvent | null = null;
  await withTenant(db, scope, async (tx) => {
    // Extra seats and extra crew places are their own subscriptions; everything else is the company's main subscription.
    if (sub.notes?.kind === 'seats') await applySeatAddonEvent(tx, companyId, sub);
    else if (sub.notes?.kind === 'crew') await applyCrewAddonEvent(tx, companyId, sub);
    else {
      await applyRazorpay(tx, companyId, sub);
      // Paid, but the customer closed the window before coming back: finish the switch here.
      await adoptPaidCheckout(tx, companyId, sub, evt.payload.payment?.entity.id ?? null);
    }
    const pay = evt.payload.payment?.entity;
    // Every payment taken (plan, extra seats, extra crew places) gets one invoice, emailed to the
    // company. The payment id is unique, so a repeated webhook never makes a second invoice.
    if (pay && pay.status === 'captured' && pay.amount > 0) {
      invoiceEvent = await issueInvoice(tx, companyId, {
        paymentId: pay.id,
        subscriptionId: sub.id,
        amountMinor: pay.amount,
        currency: pay.currency ?? sub.notes?.currency ?? 'INR',
        paidAt: pay.created_at ? new Date(pay.created_at * 1000) : new Date(),
        notes: sub.notes ?? {},
        periodStart: sub.current_start,
        periodEnd: sub.current_end,
        checkout: sub.notes?.kind ? null : await pendingCheckout(tx, companyId, sub.id),
      });
    }
    await tx.insert(billingEvents).values({
      companyId,
      type: evt.event,
      razorpayId: pay?.id ?? sub.id,
      amount: pay?.amount ?? null,
      data: { status: sub.status, current_end: sub.current_end, currency: pay?.currency ?? sub.notes?.currency ?? null },
    });
  });
  // Send the invoice email now; the outbox sweeper retries if this fails.
  if (invoiceEvent) await publishNow(db, scope, [invoiceEvent]).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
