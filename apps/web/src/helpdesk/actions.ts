'use server';
import { z } from 'zod';
import { getDb, getSession, runAction } from '@orbit/core/next';
import { withTenant, type Tx } from '@orbit/db';
import { asSuperAdmin } from '@/activity/platform';
import {
  addMessage,
  companyThreads,
  companyUnread,
  confirmFiles,
  latestUnread,
  markRead,
  needsReply,
  setStatus,
  threadCompany,
  threadDetail,
  type SendInput,
} from './data';

// Help desk actions. Company side: company admins only, always allowed (also after the free
// period ends, so a customer can still ask). Super Admin side: a real Super Admin only.

const status = z.enum(['open', 'closed']);
const uuid = z.uuid();

function adminOnly(role: string) {
  if (role !== 'company_admin') throw new Error('Only company admins can use help chat');
}

/** The chat: this company's conversations and the unread count (also polled for the badge). */
export async function helpPollAction() {
  return runAction(
    async (tx, ctx) => {
      adminOnly(ctx.role);
      return { unread: await companyUnread(tx, ctx.companyId), threads: await companyThreads(tx, ctx.companyId) };
    },
    { always: true },
  );
}

/** Opens a conversation (marks SteelConnect360's replies read). */
export async function helpOpenAction(threadId: string) {
  return runAction(
    async (tx, ctx) => {
      adminOnly(ctx.role);
      const id = uuid.parse(threadId);
      await markRead(tx, ctx.companyId, id, 'company');
      return threadDetail(tx, id, ctx.companyId);
    },
    { always: true },
  );
}

export async function helpSendAction(input: SendInput) {
  return runAction(
    async (tx, ctx) => {
      adminOnly(ctx.role);
      return addMessage(tx, ctx.companyId, 'company', { name: ctx.name, userId: ctx.userId, membershipId: ctx.membershipId }, input);
    },
    { always: true },
  );
}

export async function helpConfirmAction(fileIds: string[]) {
  return runAction(
    async (tx, ctx) => {
      adminOnly(ctx.role);
      await confirmFiles(tx, ctx.companyId, fileIds);
      return true;
    },
    { always: true },
  );
}

export async function helpStatusAction(threadId: string, to: 'open' | 'closed') {
  return runAction(
    async (tx, ctx) => {
      adminOnly(ctx.role);
      await setStatus(tx, ctx.companyId, uuid.parse(threadId), status.parse(to));
      return true;
    },
    { always: true },
  );
}

// ---------- Super Admin ----------

async function superAdmin() {
  const s = await getSession();
  if (s.state === 'ok' && s.ctx.isSuperAdmin) return { userId: s.ctx.userId, name: s.ctx.name };
  if (s.state === 'no_company' && s.isSuperAdmin) return { userId: s.userId, name: s.name };
  throw new Error('Super Admin only');
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
async function guard<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    const msg = err instanceof z.ZodError ? (err.issues[0]?.message ?? 'Check what you entered') : err instanceof Error && !('code' in err) ? err.message : "Couldn't save. Please try again.";
    if (!(err instanceof z.ZodError)) console.error(JSON.stringify({ where: 'helpdesk', error: String(err) }));
    return { ok: false, error: msg };
  }
}

/** Runs a write in the thread's company scope, as the Super Admin. */
async function inThread<T>(threadId: string, fn: (tx: Tx, companyId: string, me: { userId: string; name: string }) => Promise<T>) {
  const me = await superAdmin();
  const companyId = await asSuperAdmin(me.userId, (tx) => threadCompany(tx, threadId));
  if (!companyId) throw new Error('Conversation not found');
  return withTenant(await getDb(), { companyId, userId: me.userId }, (tx) => fn(tx, companyId, me));
}

/** For the Super Admin pop-up and menu badge: conversations waiting and the newest unread one. */
export async function deskPollAction() {
  return guard(async () => {
    const me = await superAdmin();
    return asSuperAdmin(me.userId, async (tx) => ({ needs: await needsReply(tx), latest: await latestUnread(tx) }));
  });
}

export async function deskSendAction(input: SendInput & { threadId: string }) {
  return guard(() => inThread(input.threadId, (tx, companyId, me) => addMessage(tx, companyId, 'support', { name: `${me.name} · SteelConnect360 Support`, userId: me.userId }, input)));
}

export async function deskConfirmAction(threadId: string, fileIds: string[]) {
  return guard(() => inThread(threadId, (tx, companyId) => confirmFiles(tx, companyId, fileIds)));
}

export async function deskStatusAction(threadId: string, to: 'open' | 'closed') {
  return guard(() => inThread(threadId, (tx, companyId) => setStatus(tx, companyId, threadId, status.parse(to))));
}

/** Super Admin opened the conversation: their unread count for it goes to zero. */
export async function deskReadAction(threadId: string) {
  return guard(() => inThread(threadId, (tx, companyId) => markRead(tx, companyId, threadId, 'support')));
}
