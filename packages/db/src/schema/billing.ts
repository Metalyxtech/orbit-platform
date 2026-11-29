import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { companies } from './platform';

/** Razorpay plan ids, created on first use per plan and billing cycle (global, no company). Migration 0011. */
export const billingPlans = pgTable('billing_plans', {
  key: text('key').primaryKey(), // e.g. growth_monthly
  razorpayPlanId: text('razorpay_plan_id').notNull(),
  amount: integer('amount').notNull(), // paise
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One subscription per company. No row = free trial counted from the company's sign-up. */
export const companySubscriptions = pgTable('company_subscriptions', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  plan: text('plan').notNull(),
  cycle: text('cycle').notNull(), // monthly | quarterly | halfyearly | yearly
  /** created | authenticated | active | pending | halted | cancelled | completed (Razorpay states). */
  status: text('status').notNull(),
  razorpaySubscriptionId: text('razorpay_subscription_id').unique(),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Billing settings SteelConnect360 (Super Admin) sets per company: currency, whether plans are shown, trial length. */
export const companyBilling = pgTable('company_billing', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  /** INR for Indian clients, USD for foreign clients. */
  currency: text('currency').notNull().default('INR'),
  /** Released (true): the company admin sees plans and can subscribe. Hidden (false): SteelConnect360 handles it. */
  showPlans: boolean('show_plans').notNull().default(true),
  trialDays: integer('trial_days'),
  /** Super Admin's last look at this company's payments; newer confirmations show as new. */
  seenAt: timestamp('seen_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Per-user plans (migration 0032): seats paid for by the company's main subscription. */
export const subscriptionSeats = pgTable('subscription_seats', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  seats: integer('seats').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Extra seats bought later, each its own Razorpay subscription (migration 0032). status: started | active | ended. */
export const seatAddons = pgTable(
  'seat_addons',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    razorpaySubscriptionId: text('razorpay_subscription_id').notNull().unique(),
    seats: integer('seats').notNull(),
    status: text('status').notNull().default('started'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('seat_addons_company').on(t.companyId, t.status)],
);

/** Payments and subscription events, for the billing history. */
export const billingEvents = pgTable(
  'billing_events',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    type: text('type').notNull(),
    razorpayId: text('razorpay_id'),
    amount: integer('amount'), // paise
    data: jsonb('data'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('billing_events_company').on(t.companyId, t.createdAt)],
);

/** Crew places (migration 0042): workers without a login bought as their own number on the main subscription. */
export const subscriptionCrew = pgTable('subscription_crew', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  crew: integer('crew').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** More crew places bought later, each its own Razorpay subscription (migration 0042). status: started | active | ended. */
export const crewAddons = pgTable(
  'crew_addons',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    razorpaySubscriptionId: text('razorpay_subscription_id').notNull().unique(),
    crew: integer('crew').notNull(),
    status: text('status').notNull().default('started'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('crew_addons_company').on(t.companyId, t.status)],
);

/** Who issues the subscription invoices (migration 0043): one row, kept by Super Admin. */
export const invoiceSeller = pgTable('invoice_seller', {
  id: integer('id').primaryKey().default(1),
  legalName: text('legal_name').notNull().default('Metalyx Technologies'),
  address: text('address'),
  stateCode: text('state_code'),
  country: text('country').notNull().default('India'),
  gstin: text('gstin'),
  pan: text('pan'),
  lutArn: text('lut_arn'),
  sac: text('sac').notNull().default('998314'),
  email: text('email'),
  phone: text('phone'),
  website: text('website'),
  numberPrefix: text('number_prefix').notNull().default('MX'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Running invoice number per financial year, shared by every company (migration 0043). */
export const invoiceCounters = pgTable('invoice_counters', {
  fy: text('fy').primaryKey(),
  last: integer('last').notNull().default(0),
});

/** A company's details printed on its invoices (migration 0043). */
export const companyBillingDetails = pgTable('company_billing_details', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  legalName: text('legal_name'),
  address: text('address'),
  stateCode: text('state_code'),
  country: text('country').notNull().default('India'),
  gstin: text('gstin'),
  billingEmail: text('billing_email'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Subscription invoices, one per payment (migration 0043). `doc` is the invoice as issued. */
export const billingInvoices = pgTable(
  'billing_invoices',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    number: text('number').notNull().unique(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    razorpayPaymentId: text('razorpay_payment_id').notNull().unique(),
    razorpaySubscriptionId: text('razorpay_subscription_id'),
    currency: text('currency').notNull(),
    taxable: numeric('taxable', { precision: 14, scale: 2, mode: 'number' }).notNull(),
    tax: numeric('tax', { precision: 14, scale: 2, mode: 'number' }).notNull().default(0),
    total: numeric('total', { precision: 14, scale: 2, mode: 'number' }).notNull(),
    doc: jsonb('doc').notNull(),
    emailedTo: text('emailed_to').array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('billing_invoices_company').on(t.companyId, t.issuedAt)],
);
