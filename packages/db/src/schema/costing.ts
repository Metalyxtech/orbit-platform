import { sql } from 'drizzle-orm';
import { index, numeric, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { companies, memberships } from './platform';
import { projects, timesheets } from './timesheet';

// Project costing (migration 0048): each person's cost per hour, and costs the GM adds by hand.

export const costRates = pgTable(
  'cost_rates',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => memberships.id),
    hourly: numeric('hourly', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    overtime: numeric('overtime', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    setBy: uuid('set_by').references(() => memberships.id),
    setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.membershipId] })],
);

export const projectCostItems = pgTable(
  'project_cost_items',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    /** 'manager': managers' and engineers' time not on timesheets; 'other': transport, hire, overheads… */
    kind: text('kind').$type<'manager' | 'other'>().notNull(),
    label: text('label').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2, mode: 'number' }).notNull(),
    addedBy: uuid('added_by').references(() => memberships.id),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('project_cost_items_project').on(t.companyId, t.projectId)],
);

/** Migration 0049: the currency costs are entered and reported in. */
export const costSettings = pgTable('cost_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  currency: text('currency').notNull(),
  updatedBy: uuid('updated_by').references(() => memberships.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Migration 0049: the cost per hour a week was locked with. */
export const timesheetCosts = pgTable(
  'timesheet_costs',
  {
    timesheetId: uuid('timesheet_id')
      .primaryKey()
      .references(() => timesheets.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => memberships.id),
    hourly: numeric('hourly', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    overtime: numeric('overtime', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('timesheet_costs_person').on(t.companyId, t.membershipId)],
);
