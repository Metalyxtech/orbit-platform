import { sql } from 'drizzle-orm';
import { bigint, boolean, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { companies, memberships, users } from './platform';

/**
 * Help desk (migration 0051): company admins ask SteelConnect360, Super Admin answers.
 * One thread per question; Super Admin reads all companies' threads (super_admin_read policy).
 */
export const helpThreads = pgTable(
  'help_threads',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    subject: text('subject').notNull(),
    /** open | closed */
    status: text('status').notNull().default('open'),
    createdBy: uuid('created_by').references(() => memberships.id),
    createdName: text('created_name').notNull(),
    /** Who wrote last: company (waiting on SteelConnect360) or support (waiting on the company). */
    lastFrom: text('last_from').notNull().default('company'),
    lastPreview: text('last_preview').notNull().default(''),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull().defaultNow(),
    /** Messages the other side has not opened yet. */
    supportUnread: integer('support_unread').notNull().default(0),
    companyUnread: integer('company_unread').notNull().default(0),
    messageCount: integer('message_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('help_threads_company').on(t.companyId, t.lastMessageAt), index('help_threads_inbox').on(t.status, t.lastMessageAt)],
);

export const helpMessages = pgTable(
  'help_messages',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => helpThreads.id),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** company | support */
    fromSide: text('from_side').notNull(),
    authorName: text('author_name').notNull(),
    authorUserId: uuid('author_user_id').references(() => users.id),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('help_messages_thread').on(t.threadId, t.createdAt)],
);

/** Files sent with a message (S3, under the company prefix). */
export const helpFiles = pgTable(
  'help_files',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    messageId: uuid('message_id')
      .notNull()
      .references(() => helpMessages.id),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => helpThreads.id),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    s3Key: text('s3_key').notNull(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** False until the browser finished uploading to S3. */
    uploaded: boolean('uploaded').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('help_files_thread').on(t.threadId)],
);
