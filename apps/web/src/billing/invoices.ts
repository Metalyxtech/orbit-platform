import { planLabel } from '@orbit/portal-crm/packages';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit, enqueue, newEvent, type ActionContext, type PlatformEvent, type SessionContext } from '@orbit/core';
import {
  amountInWords,
  financialYear,
  GSTIN_RE,
  gstinState,
  invoiceNumber,
  splitPaid,
  stateName,
  type InvoiceCurrency,
  type InvoiceDoc,
  type InvoiceLine,
} from '@orbit/core/invoice';
import { isNoLogin } from '@orbit/core/no-login';
import { billingInvoices, companies, companyBillingDetails, invoiceCounters, invoiceSeller, memberships, users, type Tx } from '@orbit/db';
import { crewQuote, cycleOf, planNameFor, seatQuote, type Bundle, type Cycle } from './plans';
import type { PendingCheckout } from './switch';

// Subscription invoices. Every payment Razorpay takes (a plan, extra seats or extra crew places)
// gets one numbered invoice from Metalyx Technologies, kept here and emailed to the company:
//  - Indian clients: the amount includes 18% GST (CGST + SGST in the seller's state, else IGST).
//  - Foreign clients: no GST, export of services under LUT.
// Invoice numbers run per financial year across all companies (MX/26-27/00001), never reused.

const pgCode = (err: unknown) => (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
/** Migration 0043 not run yet. */
const missing = (err: unknown) => pgCode(err) === '42P01' || /relation "(invoice_seller|invoice_counters|company_billing_details|billing_invoices)" does not exist/.test(String(err));

async function optional<T>(tx: Tx, fn: (sp: Tx) => Promise<T>, fallback: T): Promise<T> {
  try {
    return await tx.transaction((sp) => fn(sp as Tx));
  } catch (err) {
    if (missing(err)) return fallback;
    throw err;
  }
}

// ---------- Seller (Metalyx Technologies, Super Admin) ----------

export type Seller = typeof invoiceSeller.$inferSelect;
const DEFAULT_SELLER: Seller = {
  id: 1,
  legalName: 'Metalyx Technologies',
  address: null,
  stateCode: null,
  country: 'India',
  gstin: null,
  pan: null,
  lutArn: null,
  sac: '998314',
  email: null,
  phone: null,
  website: null,
  numberPrefix: 'MX',
  updatedAt: new Date(0),
};

export async function readSeller(tx: Tx): Promise<Seller> {
  const [row] = await optional(tx, (sp) => sp.select().from(invoiceSeller).where(eq(invoiceSeller.id, 1)), [] as Seller[]);
  return row ?? DEFAULT_SELLER;
}

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const gstinField = opt(15)
  .transform((v) => (v ? v.toUpperCase() : null))
  .refine((v) => !v || GSTIN_RE.test(v), 'Enter a valid 15-character GSTIN, or leave it empty');

export const sellerInput = z.object({
  legalName: z.string().trim().min(2).max(160),
  address: z.string().trim().min(5, 'Enter the registered address').max(600),
  stateCode: z.string().regex(/^\d{2}$/, 'Choose the state'),
  gstin: gstinField,
  pan: opt(10).transform((v) => (v ? v.toUpperCase() : null)),
  lutArn: opt(40),
  sac: z.string().trim().regex(/^\d{6}$/, 'SAC is 6 digits (998314 for IT services)'),
  email: z.string().trim().pipe(z.email('Enter the billing email')),
  phone: opt(30),
  website: opt(120),
  numberPrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,5}$/, 'Up to 5 letters or digits'),
});

/** Super Admin saves the seller's details (who issues the invoices). */
export async function saveSeller(tx: Tx, userId: string, raw: z.input<typeof sellerInput>) {
  const v = sellerInput.parse(raw);
  if (v.gstin && gstinState(v.gstin) !== v.stateCode) throw new Error('The GSTIN does not belong to the state chosen (its first two digits are the state code).');
  const ok = await optional(
    tx,
    async (sp) => {
      // The one seller row is created by migration 0043; only a Super Admin may update it (RLS).
      const done = await sp.update(invoiceSeller).set({ ...v, updatedAt: new Date() }).where(eq(invoiceSeller.id, 1)).returning({ id: invoiceSeller.id });
      if (!done.length) throw new Error('Only a Super Admin can change the invoice details.');
      return true;
    },
    false,
  );
  if (!ok) throw new Error('Invoice details switch on after the latest database update (migration 0043).');
  void userId;
  return { ok: true as const };
}

/** What still needs filling in before invoices look complete. */
export const sellerGaps = (s: Seller) =>
  [!s.address && 'registered address', !s.stateCode && 'state', !s.gstin && 'GSTIN', !s.lutArn && 'LUT reference (for foreign clients)', !s.email && 'billing email'].filter(
    (x): x is string => !!x,
  );

// ---------- Buyer (each company's billing details) ----------

export type BuyerDetails = typeof companyBillingDetails.$inferSelect;

export async function readBuyer(tx: Tx, companyId: string): Promise<BuyerDetails | null> {
  const [row] = await optional(tx, (sp) => sp.select().from(companyBillingDetails).where(eq(companyBillingDetails.companyId, companyId)), [] as BuyerDetails[]);
  return row ?? null;
}

export const buyerInput = z.object({
  legalName: z.string().trim().min(2, 'Enter the company’s legal name').max(160),
  address: z.string().trim().min(5, 'Enter the billing address').max(600),
  country: z.string().trim().min(2).max(60).default('India'),
  stateCode: opt(2),
  gstin: gstinField,
  billingEmail: opt(200).pipe(z.email('Enter a valid email').nullable()),
});

/** Company admin: the details printed on the company's invoices. */
export async function saveBuyer(tx: Tx, ctx: ActionContext, raw: z.input<typeof buyerInput>) {
  if (ctx.role !== 'company_admin') throw new Error('Only the company admin can change billing details');
  const v = buyerInput.parse(raw);
  const india = v.country.toLowerCase() === 'india';
  if (india && !v.stateCode) throw new Error('Choose your state: it decides CGST + SGST or IGST on your invoices.');
  if (v.gstin && v.stateCode && gstinState(v.gstin) !== v.stateCode) throw new Error('The GSTIN does not belong to the state chosen (its first two digits are the state code).');
  const values = { legalName: v.legalName, address: v.address, country: v.country, stateCode: india ? v.stateCode : null, gstin: india ? v.gstin : null, billingEmail: v.billingEmail };
  const ok = await optional(
    tx,
    async (sp) => {
      await sp
        .insert(companyBillingDetails)
        .values({ companyId: ctx.companyId, ...values, updatedAt: new Date() })
        .onConflictDoUpdate({ target: companyBillingDetails.companyId, set: { ...values, updatedAt: new Date() } });
      return true;
    },
    false,
  );
  if (!ok) throw new Error('Billing details switch on after the latest database update.');
  await audit(tx, { companyId: ctx.companyId, actorId: ctx.membershipId, action: 'billing.details', entity: 'company_billing_details', entityId: ctx.companyId, data: { summary: ['Billing details for invoices updated'] }, requestId: ctx.requestId });
  return { ok: true as const };
}

// ---------- Issuing ----------

export interface Payment {
  paymentId: string;
  subscriptionId: string;
  /** In paise / pence / cents, as Razorpay reports it. */
  amountMinor: number;
  currency: string;
  paidAt: Date;
  notes: Record<string, string>;
  periodStart: number | null;
  periodEnd: number | null;
  /** The checkout this payment belongs to, when it started a plan (seats and crew bought). */
  checkout: PendingCheckout | null;
}

const asCurrency = (c: string): InvoiceCurrency => (c === 'USD' || c === 'GBP' || c === 'AED' ? c : 'INR');
const day = (unix: number | null) => (unix ? new Date(unix * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : null);

/** What was bought, as invoice lines (before tax), adding up exactly to the taxable value. */
function linesFor(p: Payment, taxable: number, companyType: 'manufacturing' | 'production'): InvoiceLine[] {
  const n = p.notes;
  const cycle = (n.cycle ?? p.checkout?.cycle ?? 'monthly') as Cycle;
  const cycleLabel = n.cycle === 'yearly_monthly' ? 'Yearly, paid monthly' : cycleOf(cycle).label;
  if (n.kind === 'seats') return [{ description: `SteelConnect360: ${n.seats} more ${n.seats === '1' ? 'seat' : 'seats'}`, detail: 'Extra user seats on your plan', amount: taxable }];
  if (n.kind === 'crew') return [{ description: `SteelConnect360: ${n.crew} more crew ${n.crew === '1' ? 'place' : 'places'}`, detail: 'Workers without a login (crew sheet)', amount: taxable }];
  const plan = n.plan ?? p.checkout?.plan ?? '';
  if (plan === 'custom' && p.checkout?.crm) return [{ description: planLabel(p.checkout.crm), detail: cycleLabel, amount: taxable }];
  if (plan === 'custom') return [{ description: 'SteelConnect360 subscription (custom plan)', detail: cycleLabel, amount: taxable }];
  const name = planNameFor(plan, companyType) ?? 'SteelConnect360 subscription';
  const seats = p.checkout?.seats ?? 0;
  const crew = p.checkout?.crew ?? 0;
  const currency = asCurrency(p.currency);
  const bundle = plan.replace(/_users$/, '') as Bundle;
  // Itemise seats and crew places when the prices still add up to what was paid.
  if (seats && plan.endsWith('_users')) {
    const s = seatQuote(bundle, seats, cycle, currency).total;
    const c = crewQuote(crew, cycle, currency).total;
    if (Math.abs(s + c - taxable) < 1) {
      const out: InvoiceLine[] = [{ description: `SteelConnect360 ${name}: ${seats} user ${seats === 1 ? 'seat' : 'seats'}`, detail: cycleLabel, amount: Math.round((taxable - c) * 100) / 100 }];
      if (crew) out.push({ description: `Crew members without a login: ${crew}`, detail: cycleLabel, amount: c });
      return out;
    }
  }
  return [{ description: `SteelConnect360 ${name}${seats ? `: ${seats} user seats${crew ? `, ${crew} crew places` : ''}` : ''}`, detail: cycleLabel, amount: taxable }];
}

/** Next invoice number for the financial year (one shared counter, so numbers never repeat). */
async function nextNumber(tx: Tx, prefix: string, at: Date) {
  const fy = financialYear(at);
  const [row] = await tx
    .insert(invoiceCounters)
    .values({ fy, last: 1 })
    .onConflictDoUpdate({ target: invoiceCounters.fy, set: { last: sql`${invoiceCounters.last} + 1` } })
    .returning({ last: invoiceCounters.last });
  return invoiceNumber(prefix, fy, row.last);
}

/** Who gets the invoice: the billing email, and every company admin who signs in. */
async function recipients(tx: Tx, companyId: string, billingEmail: string | null | undefined) {
  const admins = await tx
    .select({ email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.companyId, companyId), eq(memberships.role, 'company_admin'), eq(memberships.status, 'active')));
  return [...new Set([billingEmail, ...admins.map((a) => a.email)].filter((e): e is string => !!e && !isNoLogin(e)).map((e) => e.toLowerCase()))];
}

/**
 * Issues the invoice for one Razorpay payment, once (the payment id is unique): numbers it, works
 * out the tax, keeps it, and queues the email. Returns the event to publish after commit, or null
 * when the payment was invoiced already (or invoices are not switched on yet).
 */
export async function issueInvoice(tx: Tx, companyId: string, p: Payment): Promise<PlatformEvent | null> {
  if (p.amountMinor <= 0) return null;
  const ready = await optional(tx, async (sp) => (await sp.select({ id: billingInvoices.id }).from(billingInvoices).where(eq(billingInvoices.razorpayPaymentId, p.paymentId))).length === 0, false);
  if (!ready) return null;
  const [company] = await tx.select({ name: companies.name, stage: companies.stage }).from(companies).where(eq(companies.id, companyId));
  if (!company) return null;
  const seller = await readSeller(tx);
  const buyer = await readBuyer(tx, companyId);
  const currency = asCurrency(p.currency);
  const exportSale = currency !== 'INR';
  const buyerState = buyer?.stateCode ?? gstinState(buyer?.gstin);
  const split = splitPaid(p.amountMinor / 100, currency, seller.stateCode, buyerState);
  const number = await nextNumber(tx, seller.numberPrefix, p.paidAt);
  const period = p.periodStart && p.periodEnd ? `${day(p.periodStart)} to ${day(p.periodEnd)}` : null;
  const doc: InvoiceDoc = {
    number,
    issuedAt: p.paidAt.toISOString(),
    currency,
    seller: {
      name: seller.legalName,
      address: seller.address,
      stateCode: seller.stateCode,
      country: seller.country,
      gstin: seller.gstin,
      pan: seller.pan,
      email: seller.email,
      phone: seller.phone,
      website: seller.website,
      lutArn: seller.lutArn,
      sac: seller.sac,
    },
    buyer: {
      name: buyer?.legalName || company.name,
      address: buyer?.address ?? null,
      stateCode: buyerState,
      country: buyer?.country ?? (exportSale ? null : 'India'),
      gstin: buyer?.gstin ?? null,
      email: buyer?.billingEmail ?? null,
    },
    lines: linesFor(p, split.taxable, 'manufacturing'),
    taxable: split.taxable,
    taxes: split.taxes,
    total: split.total,
    inWords: amountInWords(split.total, currency),
    placeOfSupply: exportSale ? (buyer?.country ?? 'Outside India') : `${stateName(buyerState) ?? 'India'}${buyerState ? ` (${buyerState})` : ''}`,
    export: exportSale,
    payment: { method: 'Razorpay', reference: p.paymentId, paidAt: p.paidAt.toISOString(), period },
    notes: [
      exportSale
        ? `Supply meant for export of services under LUT${seller.lutArn ? ` (ARN ${seller.lutArn})` : ''}, without payment of integrated tax (IGST).`
        : `Tax is payable on reverse charge: No.`,
      'This is a computer-generated invoice and does not need a signature.',
    ],
  };
  const to = await recipients(tx, companyId, buyer?.billingEmail);
  const tax = Math.round(split.taxes.reduce((s, t) => s + t.amount, 0) * 100) / 100;
  const [inv] = await tx
    .insert(billingInvoices)
    .values({ companyId, number, issuedAt: p.paidAt, razorpayPaymentId: p.paymentId, razorpaySubscriptionId: p.subscriptionId, currency, taxable: split.taxable, tax, total: split.total, doc, emailedTo: to })
    .returning({ id: billingInvoices.id });
  const event = newEvent(
    'billing.invoice_issued',
    { companyId, companyStage: company.stage, portal: 'billing', requestId: `invoice-${p.paymentId}` },
    {
      invoiceId: inv.id,
      email: to.length
        ? { to, template: 'invoice', props: { baseUrl: process.env.APP_BASE_URL ?? '', path: `/manage/company/billing/invoices/${inv.id}`, invoice: doc, company: company.name } }
        : undefined,
    },
  );
  await enqueue(tx, event);
  return event;
}

// ---------- Reading ----------

export interface InvoiceRow {
  id: string;
  number: string;
  issuedAt: string;
  currency: string;
  total: number;
  tax: number;
}

/** The company's invoices, newest first. */
export async function listInvoices(tx: Tx, ctx: SessionContext): Promise<InvoiceRow[]> {
  if (ctx.role !== 'company_admin') return [];
  const rows = await optional(
    tx,
    (sp) =>
      sp
        .select({ id: billingInvoices.id, number: billingInvoices.number, issuedAt: billingInvoices.issuedAt, currency: billingInvoices.currency, total: billingInvoices.total, tax: billingInvoices.tax })
        .from(billingInvoices)
        .where(eq(billingInvoices.companyId, ctx.companyId))
        .orderBy(desc(billingInvoices.issuedAt))
        .limit(100),
    [] as { id: string; number: string; issuedAt: Date; currency: string; total: number; tax: number }[],
  );
  return rows.map((r) => ({ ...r, issuedAt: r.issuedAt.toISOString(), total: Number(r.total), tax: Number(r.tax) }));
}

/** One invoice (company admin of that company; Super Admin through its read policy). */
export async function getInvoice(tx: Tx, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const [row] = await optional(tx, (sp) => sp.select().from(billingInvoices).where(inArray(billingInvoices.id, [id])), [] as (typeof billingInvoices.$inferSelect)[]);
  return row ? { id: row.id, companyId: row.companyId, doc: row.doc as InvoiceDoc, emailedTo: row.emailedTo } : null;
}

/** Every invoice of the company, newest first, with the tax split (company admin's invoice history and its download). */
export async function invoiceHistory(tx: Tx, ctx: SessionContext) {
  if (ctx.role !== 'company_admin') return [];
  const rows = await optional(
    tx,
    (sp) => sp.select().from(billingInvoices).where(eq(billingInvoices.companyId, ctx.companyId)).orderBy(desc(billingInvoices.issuedAt)),
    [] as (typeof billingInvoices.$inferSelect)[],
  );
  return rows.map((r) => {
    const doc = r.doc as InvoiceDoc;
    return {
      id: r.id,
      number: r.number,
      issuedAt: r.issuedAt.toISOString(),
      currency: r.currency,
      taxable: Number(r.taxable),
      tax: Number(r.tax),
      total: Number(r.total),
      taxLabel: doc.taxes.map((t) => t.label).join(' + ') || (doc.export ? 'Export under LUT' : '-'),
      period: doc.payment.period ?? '',
      reference: r.razorpayPaymentId,
      emailedTo: (r.emailedTo ?? []).join(', '),
    };
  });
}
export type InvoiceHistoryRow = Awaited<ReturnType<typeof invoiceHistory>>[number];
