import { and, asc, count, desc, eq, gt, inArray, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { companyKey, presignUpload } from '@orbit/core/aws';
import { companies, helpFiles, helpMessages, helpThreads, type Tx } from '@orbit/db';

// Help desk: a company admin asks SteelConnect360 (messages and files), Super Admin answers from
// Super Admin > Helpdesk. Company side runs in the company's scope; Super Admin reads every
// company's threads through the super_admin_read policy (migration 0051) and writes a reply in the
// thread's company scope. Lists page 50 at a time by index, so the inbox stays quick at 100,000
// companies. Not a 'use server' file: the actions files call these after their access checks.

export const PAGE = 50;
export const MAX_FILES = 5;
const MAX_BODY = 5000;

export type Side = 'company' | 'support';

export const sendInput = z
  .object({
    threadId: z.uuid().optional(),
    subject: z.string().trim().max(150).optional(),
    body: z.string().trim().max(MAX_BODY),
    files: z
      .array(z.object({ name: z.string().trim().min(1).max(200), type: z.string().max(120), size: z.number().int().positive() }))
      .max(MAX_FILES, `Up to ${MAX_FILES} files per message`)
      .default([]),
  })
  .refine((v) => v.body.length > 0 || v.files.length > 0, { message: 'Write a message or attach a file' });
export type SendInput = z.input<typeof sendInput>;

const preview = (body: string, files: number) => (body ? body.replace(/\s+/g, ' ').slice(0, 140) : `${files} file${files === 1 ? '' : 's'}`);

/**
 * Adds a message (a new thread when the company starts one) and reserves its files. Returns the
 * thread and a 5-minute upload link per file; the browser uploads, then confirms with confirmFiles.
 */
export async function addMessage(
  tx: Tx,
  companyId: string,
  side: Side,
  author: { name: string; userId: string | null; membershipId?: string | null },
  raw: SendInput,
) {
  const v = sendInput.parse(raw);
  let threadId = v.threadId;
  if (!threadId) {
    if (side !== 'company') throw new Error('Only the company starts a conversation');
    const subject = v.subject || preview(v.body, v.files.length).slice(0, 80) || 'Question';
    const [t] = await tx
      .insert(helpThreads)
      .values({ companyId, subject, createdBy: author.membershipId ?? null, createdName: author.name })
      .returning({ id: helpThreads.id });
    threadId = t.id;
  } else {
    const [t] = await tx.select({ id: helpThreads.id }).from(helpThreads).where(and(eq(helpThreads.id, threadId), eq(helpThreads.companyId, companyId)));
    if (!t) throw new Error('Conversation not found');
  }
  const [m] = await tx
    .insert(helpMessages)
    .values({ threadId, companyId, fromSide: side, authorName: author.name, authorUserId: author.userId, body: v.body })
    .returning({ id: helpMessages.id, createdAt: helpMessages.createdAt });
  await tx
    .update(helpThreads)
    .set({
      lastFrom: side,
      lastPreview: preview(v.body, v.files.length),
      lastMessageAt: m.createdAt,
      messageCount: sql`${helpThreads.messageCount} + 1`,
      // The writer has read everything; the other side has one more to read. A company message reopens the thread.
      ...(side === 'company'
        ? { supportUnread: sql`${helpThreads.supportUnread} + 1`, companyUnread: 0, status: 'open' }
        : { companyUnread: sql`${helpThreads.companyUnread} + 1`, supportUnread: 0 }),
    })
    .where(eq(helpThreads.id, threadId));
  const uploads: { fileId: string; url: string; name: string }[] = [];
  for (const f of v.files) {
    const [row] = await tx
      .insert(helpFiles)
      .values({ messageId: m.id, threadId, companyId, s3Key: 'pending', fileName: f.name, contentType: f.type, sizeBytes: f.size })
      .returning({ id: helpFiles.id });
    const key = companyKey(companyId, 'help', threadId, `${row.id}-${f.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120)}`);
    // Checks the type and the 10 MB limit. Storage not reachable: say so plainly (the message is not saved).
    const url = await presignUpload(key, f.type, f.size).catch((err: unknown) => {
      if (err instanceof Error && /type not allowed|larger than/.test(err.message)) throw err;
      console.error(JSON.stringify({ where: 'helpdesk.upload', error: String(err) }));
      throw new Error('Files cannot be uploaded right now. Send the message without files, or try again later.');
    });
    await tx.update(helpFiles).set({ s3Key: key }).where(eq(helpFiles.id, row.id));
    uploads.push({ fileId: row.id, url, name: f.name });
  }
  return { threadId, messageId: m.id, uploads };
}

/** The browser finished uploading these files. */
export async function confirmFiles(tx: Tx, companyId: string, ids: string[]) {
  const ok = z.array(z.uuid()).max(MAX_FILES).parse(ids);
  if (ok.length) await tx.update(helpFiles).set({ uploaded: true }).where(and(eq(helpFiles.companyId, companyId), inArray(helpFiles.id, ok)));
}

export type ThreadRow = {
  id: string;
  subject: string;
  status: string;
  lastFrom: string;
  lastPreview: string;
  lastMessageAt: Date;
  supportUnread: number;
  companyUnread: number;
  messageCount: number;
  createdName: string;
};

const threadCols = {
  id: helpThreads.id,
  subject: helpThreads.subject,
  status: helpThreads.status,
  lastFrom: helpThreads.lastFrom,
  lastPreview: helpThreads.lastPreview,
  lastMessageAt: helpThreads.lastMessageAt,
  supportUnread: helpThreads.supportUnread,
  companyUnread: helpThreads.companyUnread,
  messageCount: helpThreads.messageCount,
  createdName: helpThreads.createdName,
};

/** A company's conversations, latest first (the help chat). */
export async function companyThreads(tx: Tx, companyId: string): Promise<ThreadRow[]> {
  return tx.select(threadCols).from(helpThreads).where(eq(helpThreads.companyId, companyId)).orderBy(desc(helpThreads.lastMessageAt)).limit(PAGE);
}

/** Replies from SteelConnect360 the company has not opened yet (the chat button's badge). */
export async function companyUnread(tx: Tx, companyId: string) {
  const [r] = await tx
    .select({ n: sql<number>`coalesce(sum(${helpThreads.companyUnread}), 0)::int` })
    .from(helpThreads)
    .where(and(eq(helpThreads.companyId, companyId), gt(helpThreads.companyUnread, 0)));
  return r?.n ?? 0;
}

export type HelpMessage = {
  id: string;
  fromSide: Side;
  authorName: string;
  body: string;
  createdAt: Date;
  files: { id: string; name: string; type: string; size: number }[];
};

/** One conversation with its messages and uploaded files (up to its last 500 messages). */
export async function threadDetail(tx: Tx, threadId: string, companyId?: string) {
  const [t] = await tx
    .select({ ...threadCols, companyId: helpThreads.companyId, company: companies.name })
    .from(helpThreads)
    .innerJoin(companies, eq(companies.id, helpThreads.companyId))
    .where(and(eq(helpThreads.id, threadId), companyId ? eq(helpThreads.companyId, companyId) : undefined));
  if (!t) return null;
  const msgs = (await tx.select().from(helpMessages).where(eq(helpMessages.threadId, t.id)).orderBy(desc(helpMessages.createdAt)).limit(500)).reverse();
  const files = await tx
    .select({ id: helpFiles.id, messageId: helpFiles.messageId, name: helpFiles.fileName, type: helpFiles.contentType, size: helpFiles.sizeBytes })
    .from(helpFiles)
    .where(and(eq(helpFiles.threadId, t.id), eq(helpFiles.uploaded, true)));
  const messages: HelpMessage[] = msgs.map((m) => ({
    id: m.id,
    fromSide: m.fromSide as Side,
    authorName: m.authorName,
    body: m.body,
    createdAt: m.createdAt,
    files: files.filter((f) => f.messageId === m.id).map(({ messageId: _m, ...f }) => f),
  }));
  return { thread: t, messages };
}
export type ThreadDetail = NonNullable<Awaited<ReturnType<typeof threadDetail>>>;

/** The side opened the conversation: nothing unread for them. */
export async function markRead(tx: Tx, companyId: string, threadId: string, side: Side) {
  await tx
    .update(helpThreads)
    .set(side === 'company' ? { companyUnread: 0 } : { supportUnread: 0 })
    .where(and(eq(helpThreads.id, threadId), eq(helpThreads.companyId, companyId)));
}

export async function setStatus(tx: Tx, companyId: string, threadId: string, status: 'open' | 'closed') {
  await tx.update(helpThreads).set({ status }).where(and(eq(helpThreads.id, threadId), eq(helpThreads.companyId, companyId)));
}

/** A file of this company's help desk (for the download link). */
export async function helpFile(tx: Tx, companyId: string, fileId: string) {
  const [f] = await tx
    .select({ s3Key: helpFiles.s3Key })
    .from(helpFiles)
    .where(and(eq(helpFiles.id, fileId), eq(helpFiles.companyId, companyId), eq(helpFiles.uploaded, true)));
  return f ?? null;
}

// ---------- Super Admin (reads through super_admin_read) ----------

export type InboxView = 'needs' | 'waiting' | 'open' | 'closed' | 'all';
export const INBOX_VIEWS: { id: InboxView; label: string }[] = [
  { id: 'needs', label: 'Needs reply' },
  { id: 'waiting', label: 'Waiting on customer' },
  { id: 'open', label: 'All open' },
  { id: 'closed', label: 'Solved' },
  { id: 'all', label: 'All' },
];

const viewWhere = (view: InboxView): SQL | undefined =>
  view === 'needs'
    ? and(eq(helpThreads.status, 'open'), eq(helpThreads.lastFrom, 'company'))
    : view === 'waiting'
      ? and(eq(helpThreads.status, 'open'), eq(helpThreads.lastFrom, 'support'))
      : view === 'open'
        ? eq(helpThreads.status, 'open')
        : view === 'closed'
          ? eq(helpThreads.status, 'closed')
          : undefined;

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Counts for the Helpdesk tabs and the menu badge. */
export async function inboxCounts(tx: Tx) {
  const [r] = await tx
    .select({
      needs: sql<number>`count(*) filter (where ${helpThreads.status} = 'open' and ${helpThreads.lastFrom} = 'company')::int`,
      waiting: sql<number>`count(*) filter (where ${helpThreads.status} = 'open' and ${helpThreads.lastFrom} = 'support')::int`,
      open: sql<number>`count(*) filter (where ${helpThreads.status} = 'open')::int`,
      closed: sql<number>`count(*) filter (where ${helpThreads.status} = 'closed')::int`,
      unread: sql<number>`count(*) filter (where ${helpThreads.supportUnread} > 0)::int`,
    })
    .from(helpThreads);
  return { needs: r?.needs ?? 0, waiting: r?.waiting ?? 0, open: r?.open ?? 0, closed: r?.closed ?? 0, unread: r?.unread ?? 0 };
}

/** Conversations across companies, latest first, 50 a page; search by company or subject. */
export async function inboxThreads(tx: Tx, opts: { view: InboxView; q?: string; companyId?: string; page: number }) {
  const q = (opts.q ?? '').trim().slice(0, 80);
  const where = and(
    viewWhere(opts.view),
    opts.companyId ? eq(helpThreads.companyId, opts.companyId) : undefined,
    q ? sql`(${companies.name} ilike ${like(q)} or ${helpThreads.subject} ilike ${like(q)})` : undefined,
  );
  const [{ n }] = await tx.select({ n: count() }).from(helpThreads).innerJoin(companies, eq(companies.id, helpThreads.companyId)).where(where);
  const rows = await tx
    .select({ ...threadCols, companyId: helpThreads.companyId, company: companies.name })
    .from(helpThreads)
    .innerJoin(companies, eq(companies.id, helpThreads.companyId))
    .where(where)
    // Needs reply: the longest waiting first. Otherwise: latest first.
    .orderBy(opts.view === 'needs' ? asc(helpThreads.lastMessageAt) : desc(helpThreads.lastMessageAt))
    .limit(PAGE)
    .offset(Math.max(0, opts.page - 1) * PAGE);
  return { total: n, rows };
}

/** Companies that asked, with their open and waiting conversations: the company-wise view. */
export async function inboxCompanies(tx: Tx, opts: { q?: string; page: number; view: InboxView }) {
  const q = (opts.q ?? '').trim().slice(0, 80);
  const where = and(viewWhere(opts.view), q ? sql`${companies.name} ilike ${like(q)}` : undefined);
  const needs = sql<number>`count(*) filter (where ${helpThreads.status} = 'open' and ${helpThreads.lastFrom} = 'company')::int`;
  const last = sql<Date>`max(${helpThreads.lastMessageAt})`;
  const [{ n }] = await tx
    .select({ n: sql<number>`count(distinct ${helpThreads.companyId})::int` })
    .from(helpThreads)
    .innerJoin(companies, eq(companies.id, helpThreads.companyId))
    .where(where);
  const rows = await tx
    .select({
      companyId: helpThreads.companyId,
      company: companies.name,
      threads: sql<number>`count(*)::int`,
      open: sql<number>`count(*) filter (where ${helpThreads.status} = 'open')::int`,
      needs,
      unread: sql<number>`coalesce(sum(${helpThreads.supportUnread}), 0)::int`,
      last,
    })
    .from(helpThreads)
    .innerJoin(companies, eq(companies.id, helpThreads.companyId))
    .where(where)
    .groupBy(helpThreads.companyId, companies.name)
    .orderBy(desc(needs), desc(last))
    .limit(PAGE)
    .offset(Math.max(0, opts.page - 1) * PAGE);
  return { total: n, rows: rows.map((r) => ({ ...r, last: new Date(r.last) })) };
}

/** Conversations waiting on SteelConnect360 (the Helpdesk menu badge; a partial index keeps it cheap). */
export async function needsReply(tx: Tx) {
  const [r] = await tx
    .select({ n: count() })
    .from(helpThreads)
    .where(and(eq(helpThreads.status, 'open'), eq(helpThreads.lastFrom, 'company')));
  return r?.n ?? 0;
}

/** The newest unread message for Super Admin (the pop-up), or null. */
export async function latestUnread(tx: Tx) {
  const [r] = await tx
    .select({ id: helpThreads.id, subject: helpThreads.subject, preview: helpThreads.lastPreview, at: helpThreads.lastMessageAt, company: companies.name })
    .from(helpThreads)
    .innerJoin(companies, eq(companies.id, helpThreads.companyId))
    .where(gt(helpThreads.supportUnread, 0))
    .orderBy(desc(helpThreads.lastMessageAt))
    .limit(1);
  return r ?? null;
}

/** Which company a thread belongs to (Super Admin writes in that company's scope). */
export async function threadCompany(tx: Tx, threadId: string) {
  const [t] = await tx.select({ companyId: helpThreads.companyId }).from(helpThreads).where(eq(helpThreads.id, z.uuid().parse(threadId)));
  return t?.companyId ?? null;
}
