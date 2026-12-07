import { sql } from 'drizzle-orm';
import { index, numeric, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { companies, memberships } from './platform';
import { projects } from './timesheet';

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
