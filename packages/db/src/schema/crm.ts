import { sql } from 'drizzle-orm';
import { boolean, date, doublePrecision, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { companies, memberships } from './platform';

// CRM for real estate (migrations 0052 and 0053). Used by portals/crm only.
const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const companyId = () => uuid('company_id').notNull().references(() => companies.id);
const member = (name: string) => uuid(name).references(() => memberships.id);
const tz = (name: string) => timestamp(name, { withTimezone: true });
const num = (name: string, precision = 14) => numeric(name, { precision, scale: 2, mode: 'number' });

/** Company configuration, counters and connection keys (tokens are stored encrypted). */
export const crmSettings = pgTable('crm_settings', {
  companyId: uuid('company_id').primaryKey().references(() => companies.id),
  discountLimit: num('discount_limit', 5).notNull().default(2),
  holdHours: integer('hold_hours').notNull().default(48),
  gstPct: num('gst_pct', 5).notNull().default(5),
  stampPct: num('stamp_pct', 5).notNull().default(8),
  regPct: num('reg_pct', 5).notNull().default(2),
  workStart: text('work_start').notNull().default('09:30'),
  graceMinutes: integer('grace_minutes').notNull().default(15),
  selfieRequired: boolean('selfie_required').notNull().default(true),
  autoAssign: boolean('auto_assign').notNull().default(true),
  assignCursor: integer('assign_cursor').notNull().default(0),
  bookingNo: integer('booking_no').notNull().default(0),
  invoiceNo: integer('invoice_no').notNull().default(0),
  leadSecret: text('lead_secret').notNull().default(sql`replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')`),
  waPhoneId: text('wa_phone_id'),
  waToken: text('wa_token'),
  waAppSecret: text('wa_app_secret'),
  legalName: text('legal_name'),
  gstin: text('gstin'),
  address: text('address'),
  updatedAt: tz('updated_at').notNull().defaultNow(),
});

export const crmProjects = pgTable('crm_projects', {
  id: id(),
  companyId: companyId(),
  name: text('name').notNull(),
  location: text('location'),
  reraNo: text('rera_no'),
  possession: text('possession'),
  /** Price per sq ft on the first floor, and what each higher floor adds per sq ft. */
  rate: num('rate', 12).notNull().default(0),
  floorRise: num('floor_rise', 12).notNull().default(0),
  parkingPrice: num('parking_price').notNull().default(0),
  amenitiesPrice: num('amenities_price').notNull().default(0),
  /** Payment stages: [{ name, pct }], adding up to 100. */
  plan: jsonb('plan').$type<{ name: string; pct: number }[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: tz('created_at').notNull().defaultNow(),
});

/** A buyer. One per phone number and company. */
export const crmLeads = pgTable(
  'crm_leads',
  {
    id: id(),
    companyId: companyId(),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    phoneNorm: text('phone_norm').notNull(),
    email: text('email'),
    source: text('source').notNull().default('Other'),
    projectId: uuid('project_id').references(() => crmProjects.id, { onDelete: 'set null' }),
    requirement: text('requirement'),
    budgetLakh: num('budget_lakh', 10),
    stage: text('stage').$type<'new' | 'contacted' | 'visit' | 'negotiation' | 'booked' | 'lost'>().notNull().default('new'),
    interest: text('interest').$type<'hot' | 'warm' | 'cold'>().notNull().default('warm'),
    lostReason: text('lost_reason'),
    ownerId: member('owner_id'),
    firstContactAt: tz('first_contact_at'),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: tz('created_at').notNull().defaultNow(),
    updatedAt: tz('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_leads_phone').on(t.companyId, t.phoneNorm), index('crm_leads_list').on(t.companyId, t.stage, t.createdAt), index('crm_leads_owner').on(t.companyId, t.ownerId, t.stage)],
);

export const crmActivities = pgTable(
  'crm_activities',
  {
    id: id(),
    companyId: companyId(),
    leadId: uuid('lead_id').notNull().references(() => crmLeads.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('system'),
    text: text('text').notNull(),
    byId: member('by_id'),
    at: tz('at').notNull().defaultNow(),
  },
  (t) => [index('crm_activities_lead').on(t.leadId, t.at)],
);

export const crmUnits = pgTable(
  'crm_units',
  {
    id: id(),
    companyId: companyId(),
    projectId: uuid('project_id').notNull().references(() => crmProjects.id, { onDelete: 'cascade' }),
    tower: text('tower').notNull(),
    floor: integer('floor').notNull().default(1),
    unitNo: text('unit_no').notNull(),
    type: text('type').notNull(),
    area: num('area', 10).notNull(),
    facing: text('facing'),
    /** Fixed price; empty = worked out from the project's rate. */
    price: num('price'),
    /** A hold past hold_until counts as available. */
    status: text('status').$type<'available' | 'held' | 'booked' | 'blocked'>().notNull().default('available'),
    leadId: uuid('lead_id').references(() => crmLeads.id, { onDelete: 'set null' }),
    heldBy: member('held_by'),
    holdUntil: tz('hold_until'),
  },
  (t) => [uniqueIndex('crm_units_no').on(t.projectId, t.unitNo), index('crm_units_company').on(t.companyId, t.projectId, t.status)],
);

export const crmDiscounts = pgTable('crm_discounts', {
  id: id(),
  companyId: companyId(),
  leadId: uuid('lead_id').notNull().references(() => crmLeads.id, { onDelete: 'cascade' }),
  unitId: uuid('unit_id').notNull().references(() => crmUnits.id, { onDelete: 'cascade' }),
  pct: num('pct', 5).notNull(),
  reason: text('reason'),
  status: text('status').$type<'pending' | 'approved' | 'rejected'>().notNull().default('pending'),
  byId: member('by_id').notNull(),
  decidedBy: member('decided_by'),
  decidedAt: tz('decided_at'),
  createdAt: tz('created_at').notNull().defaultNow(),
});

/** Follow-ups: calls, site visits, meetings and to-dos. */
export const crmTasks = pgTable('crm_tasks', {
  id: id(),
  companyId: companyId(),
  leadId: uuid('lead_id').references(() => crmLeads.id, { onDelete: 'cascade' }),
  ownerId: member('owner_id').notNull(),
  kind: text('kind').$type<'call' | 'visit' | 'meeting' | 'task'>().notNull().default('task'),
  title: text('title').notNull(),
  dueAt: tz('due_at').notNull(),
  doneAt: tz('done_at'),
  outcome: text('outcome'),
  createdAt: tz('created_at').notNull().defaultNow(),
});

export const crmBookings = pgTable('crm_bookings', {
  id: id(),
  companyId: companyId(),
  number: text('number').notNull(),
  leadId: uuid('lead_id').notNull().references(() => crmLeads.id),
  unitId: uuid('unit_id').notNull().references(() => crmUnits.id),
  ownerId: member('owner_id'),
  agreementValue: num('agreement_value').notNull(),
  gst: num('gst').notNull(),
  stamp: num('stamp').notNull(),
  registration: num('registration').notNull(),
  discountPct: num('discount_pct', 5).notNull().default(0),
  parking: integer('parking').notNull().default(0),
  status: text('status').$type<'active' | 'cancelled'>().notNull().default('active'),
  cancelReason: text('cancel_reason'),
  bookedBy: member('booked_by').notNull(),
  bookedAt: tz('booked_at').notNull().defaultNow(),
});

/** Payment stages of a booking; a stage becomes an invoice when it is raised. */
export const crmMilestones = pgTable('crm_milestones', {
  id: id(),
  companyId: companyId(),
  bookingId: uuid('booking_id').notNull().references(() => crmBookings.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  name: text('name').notNull(),
  pct: num('pct', 5).notNull(),
  taxable: num('taxable').notNull(),
  gst: num('gst').notNull(),
  invoiceNo: text('invoice_no'),
  invoicedOn: date('invoiced_on'),
  dueOn: date('due_on'),
});

export const crmReceipts = pgTable('crm_receipts', {
  id: id(),
  companyId: companyId(),
  milestoneId: uuid('milestone_id').notNull().references(() => crmMilestones.id, { onDelete: 'cascade' }),
  amount: num('amount').notNull(),
  mode: text('mode').notNull(),
  reference: text('reference'),
  receivedOn: date('received_on').notNull(),
  byId: member('by_id').notNull(),
  createdAt: tz('created_at').notNull().defaultNow(),
});

export const crmTemplates = pgTable('crm_templates', {
  id: id(),
  companyId: companyId(),
  name: text('name').notNull(),
  body: text('body').notNull(),
  metaName: text('meta_name'),
  metaLang: text('meta_lang').notNull().default('en'),
});

export const crmMessages = pgTable('crm_messages', {
  id: id(),
  companyId: companyId(),
  leadId: uuid('lead_id').notNull().references(() => crmLeads.id, { onDelete: 'cascade' }),
  direction: text('direction').$type<'in' | 'out'>().notNull(),
  body: text('body').notNull(),
  status: text('status').notNull().default('queued'),
  error: text('error'),
  waId: text('wa_id'),
  readAt: tz('read_at'),
  byId: member('by_id'),
  at: tz('at').notNull().defaultNow(),
});

/** Who gets new leads from a source or project (before the round-robin). */
export const crmRules = pgTable('crm_rules', {
  id: id(),
  companyId: companyId(),
  source: text('source'),
  projectId: uuid('project_id').references(() => crmProjects.id, { onDelete: 'cascade' }),
  ownerId: member('owner_id').notNull(),
  createdAt: tz('created_at').notNull().defaultNow(),
});

export const crmSites = pgTable('crm_sites', {
  id: id(),
  companyId: companyId(),
  name: text('name').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  radiusM: integer('radius_m').notNull().default(200),
});

/** Selfie check-in, one per person and day. */
export const crmCheckins = pgTable(
  'crm_checkins',
  {
    id: id(),
    companyId: companyId(),
    membershipId: member('membership_id').notNull(),
    day: date('day').notNull(),
    inAt: tz('in_at').notNull().defaultNow(),
    outAt: tz('out_at'),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    accuracyM: integer('accuracy_m'),
    place: text('place').$type<'onsite' | 'away' | 'unknown'>().notNull().default('unknown'),
    siteName: text('site_name'),
    distanceM: integer('distance_m'),
    late: boolean('late').notNull().default(false),
    selfieKey: text('selfie_key'),
    confirmed: boolean('confirmed').notNull().default(false),
  },
  (t) => [uniqueIndex('crm_checkins_day').on(t.companyId, t.membershipId, t.day)],
);

export const crmTargets = pgTable(
  'crm_targets',
  {
    companyId: companyId(),
    membershipId: member('membership_id').notNull(),
    month: date('month').notNull(),
    bookings: integer('bookings').notNull().default(0),
    visits: integer('visits').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.membershipId, t.month] })],
);

/** The subscription's size (migration 0053). sites: property sites included, null = all of them. */
export const crmPlans = pgTable('crm_plans', {
  companyId: uuid('company_id').primaryKey().references(() => companies.id),
  people: integer('people').notNull(),
  sites: integer('sites'),
  /** A smaller plan that starts when the paid period ends. */
  next: jsonb('next').$type<{ people: number; sites: number | null; from: string }>(),
  /** An upgrade paid up front; its unused days count towards the next upgrade. */
  paid: jsonb('paid').$type<{ amount: number; from: string; until: string }>(),
  updatedAt: tz('updated_at').notNull().defaultNow(),
});

/** One property site (99acres, Magicbricks...) that sends its leads here (migration 0053). */
export const crmPortals = pgTable('crm_portals', {
  id: id(),
  companyId: companyId(),
  site: text('site').notNull(),
  name: text('name').notNull(),
  secret: text('secret').notNull().default(sql`replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')`),
  state: text('state').$type<'chosen' | 'waiting' | 'connected'>().notNull().default('chosen'),
  askedAt: tz('asked_at'),
  connectedAt: tz('connected_at'),
  testedAt: tz('tested_at'),
  lastAt: tz('last_at'),
  leads: integer('leads').notNull().default(0),
  ownerId: member('owner_id'),
  /** What the site calls each project, and which project that is (null: not matched yet). */
  listings: jsonb('listings').$type<Record<string, string | null>>().notNull().default({}),
  problem: text('problem'),
  problemAt: tz('problem_at'),
  createdAt: tz('created_at').notNull().defaultNow(),
});

/** WhatsApp credits: whether SteelConnect360 pays Meta for this company's number, and an agreed amount. */
export const crmWhatsapp = pgTable('crm_whatsapp', {
  companyId: uuid('company_id').primaryKey().references(() => companies.id),
  hosted: boolean('hosted').notNull().default(false),
  /** Credits a month; null = what the plan includes. */
  credits: integer('credits'),
  updatedAt: tz('updated_at').notNull().defaultNow(),
});
export const crmCredits = pgTable('crm_credits', {
  messageId: uuid('message_id').primaryKey(),
  companyId: companyId(),
  credits: integer('credits').notNull(),
  template: text('template'),
  /** What Meta billed it as; null until Meta says. */
  category: text('category'),
  at: tz('at').notNull().defaultNow(),
});

/** Projects and property sites a person may work with in the CRM. No row, or null = all of them. */
export const crmAccess = pgTable('crm_access', {
  membershipId: uuid('membership_id').primaryKey().references(() => memberships.id, { onDelete: 'cascade' }),
  companyId: companyId(),
  projects: uuid('projects').array(),
  sites: text('sites').array(),
  updatedAt: tz('updated_at').notNull().defaultNow(),
});
