import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@orbit/core';
import { findSecret } from '@orbit/core/aws';
import { seal, unseal } from '@orbit/core/seal';
import { crmLeads, crmMessages, crmProjects, crmSettings, crmTemplates, type Tx } from '@orbit/db';
import { DEFAULT_TEMPLATES, fillTemplate, isBoss, templateParams, waLink } from '../config';
import { creditUse, isHosted, release, reserve, setHosted, settle } from './credits';
import { capture } from './leads';
import { leadAccess, myAccess } from './access';
import { isDuplicate, leadScope, lockLead, log, myRole, requireRole, settings, SYSTEM, touched } from './shared';

// Two ways to write to a buyer:
//  - click to chat: opens WhatsApp on the person's own phone or computer. Free, nothing to set up.
//  - WhatsApp Cloud API: once the admin connects the company's number, messages go out and come in here.

const GRAPH = 'https://graph.facebook.com/v23.0';
const DAY = 864e5;

/** The key companies' connection tokens are encrypted with (the same one accounting connections use). */
async function tokenKey() {
  const k = await findSecret('accountingTokenKey');
  if (!k) throw new Error('WhatsApp connections are not switched on for this server yet. Ask SteelConnect360 to set accountingTokenKey.');
  return k;
}
export const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};
/** The "Verify token" typed into Meta's webhook page. */
export const verifyToken = (leadSecret: string) => createHash('sha256').update(`whatsapp:${leadSecret}`).digest('hex').slice(0, 32);

const connectInput = z.object({
  phoneId: z.string().trim().regex(/^\d{5,25}$/, 'The Phone number ID is a long number, copied from Meta (not the phone number itself)'),
  token: z.string().trim().min(40, 'Paste the permanent access token').max(1000),
  appSecret: z.string().trim().regex(/^[0-9a-f]{32}$/i, 'The App secret is 32 letters and numbers'),
});
/** A number SteelConnect360 runs and pays for is changed by SteelConnect360 only. */
async function ownNumber(tx: Tx, ctx: SessionContext) {
  if (ctx.membershipId !== SYSTEM && (await isHosted(tx, ctx.companyId))) throw new Error('SteelConnect360 runs this number for you. Ask in the help chat to change it.');
}
export async function connect(tx: Tx, ctx: SessionContext, raw: z.input<typeof connectInput>) {
  requireRole(await myRole(tx, ctx), 'admin');
  await ownNumber(tx, ctx);
  const v = connectInput.parse(raw);
  const key = await tokenKey();
  await settings(tx, ctx.companyId);
  await tx.update(crmSettings).set({ waPhoneId: v.phoneId, waToken: seal(v.token, key), waAppSecret: seal(v.appSecret, key), updatedAt: new Date() }).where(eq(crmSettings.companyId, ctx.companyId));
  // Connected by SteelConnect360: its Meta account pays, so the plan's messages apply.
  if (ctx.membershipId === SYSTEM) await setHosted(tx, ctx.companyId, true);
  return { ok: true as const };
}
export async function disconnect(tx: Tx, ctx: SessionContext) {
  requireRole(await myRole(tx, ctx), 'admin');
  await ownNumber(tx, ctx);
  if (ctx.membershipId === SYSTEM) await setHosted(tx, ctx.companyId, false);
  await tx.update(crmSettings).set({ waPhoneId: null, waToken: null, waAppSecret: null }).where(eq(crmSettings.companyId, ctx.companyId));
  return { ok: true as const };
}

/** The company's templates; the three starters are added the first time. */
export async function templates(tx: Tx, ctx: SessionContext) {
  const read = () => tx.select().from(crmTemplates).where(eq(crmTemplates.companyId, ctx.companyId)).orderBy(crmTemplates.name);
  const rows = await read();
  if (rows.length) return rows;
  await tx.insert(crmTemplates).values(DEFAULT_TEMPLATES.map((t) => ({ ...t, companyId: ctx.companyId }))).onConflictDoNothing();
  return read();
}
const templateInput = z.object({ id: z.uuid().optional(), name: z.string().trim().min(2, 'Name the template').max(60), body: z.string().trim().min(5, 'Write the message').max(1000), metaName: z.string().trim().regex(/^[a-z0-9_]*$/, 'Approved names use small letters, numbers and _').max(100).optional(), metaLang: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'Use a language code such as en or en_US').default('en') });
export async function saveTemplate(tx: Tx, ctx: SessionContext, raw: z.input<typeof templateInput>) {
  requireRole(await myRole(tx, ctx), 'manager');
  const { id, ...v } = templateInput.parse(raw);
  const row = { ...v, metaName: v.metaName || null };
  try {
    await tx.transaction((sp) => (id ? sp.update(crmTemplates).set(row).where(and(eq(crmTemplates.companyId, ctx.companyId), eq(crmTemplates.id, id))) : sp.insert(crmTemplates).values({ ...row, companyId: ctx.companyId })));
  } catch (err) {
    if (isDuplicate(err)) throw new Error('A template with this name already exists');
    throw err;
  }
  return { ok: true as const };
}

async function fillFor(tx: Tx, ctx: SessionContext, lead: { name: string; projectId: string | null }) {
  const [p] = lead.projectId ? await tx.select({ name: crmProjects.name }).from(crmProjects).where(eq(crmProjects.id, lead.projectId)) : [];
  return { name: lead.name.split(' ')[0], project: p?.name ?? 'our project', owner: ctx.name, company: ctx.companyName };
}

/** Click to chat: writes it in the buyer's history and returns the WhatsApp link. */
export async function openChat(tx: Tx, ctx: SessionContext, raw: { leadId: string; templateId?: string | null }) {
  const lead = await lockLead(tx, ctx, await myRole(tx, ctx), z.uuid().parse(raw.leadId));
  const t = raw.templateId ? (await templates(tx, ctx)).find((x) => x.id === raw.templateId) : null;
  const text = t ? fillTemplate(t.body, await fillFor(tx, ctx, lead)) : '';
  await log(tx, ctx, lead.id, 'whatsapp', t ? `Opened WhatsApp with "${t.name}"` : 'Opened WhatsApp');
  await touched(tx, lead);
  return { url: waLink(lead.phoneNorm, text) };
}

const lastIn = async (tx: Tx, leadId: string) => (await tx.select({ at: crmMessages.at }).from(crmMessages).where(and(eq(crmMessages.leadId, leadId), eq(crmMessages.direction, 'in'))).orderBy(desc(crmMessages.at)).limit(1))[0]?.at ?? null;

/**
 * Sending through the API, step 1 of 3: checks and records the message. The call to Meta is made
 * outside the database transaction (deliver), then finish writes how it went.
 */
export async function prepare(tx: Tx, ctx: SessionContext, raw: { leadId: string; text?: string; templateId?: string | null }) {
  const lead = await lockLead(tx, ctx, await myRole(tx, ctx), z.uuid().parse(raw.leadId));
  const cfg = await settings(tx, ctx.companyId);
  if (!cfg.waPhoneId || !cfg.waToken) throw new Error('WhatsApp is not connected yet. Use "Open in WhatsApp", or connect it under Connect lead sources.');
  const token = unseal<string>(cfg.waToken, await tokenKey());
  if (!token) throw new Error('The WhatsApp connection has to be made again (Connect lead sources).');
  const t = raw.templateId ? (await templates(tx, ctx)).find((x) => x.id === raw.templateId) : null;
  const fill = await fillFor(tx, ctx, lead);
  const last = await lastIn(tx, lead.id);
  const open = !!last && Date.now() - last.getTime() < DAY;
  let message: Record<string, unknown>;
  let body: string;
  if (t?.metaName) {
    body = fillTemplate(t.body, fill);
    const params = templateParams(t.body, fill);
    message = { type: 'template', template: { name: t.metaName, language: { code: t.metaLang }, ...(params.length ? { components: [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }] } : {}) } };
  } else {
    if (!open) throw new Error('WhatsApp allows free text only within 24 hours of the buyer’s last message. Choose an approved template, or use "Open in WhatsApp".');
    body = t ? fillTemplate(t.body, fill) : z.string().trim().min(1, 'Write a message').max(4000).parse(raw.text);
    message = { type: 'text', text: { body } };
  }
  const [m] = await tx.insert(crmMessages).values({ companyId: ctx.companyId, leadId: lead.id, direction: 'out', body, status: 'queued', byId: ctx.membershipId }).returning({ id: crmMessages.id });
  await reserve(tx, ctx.companyId, { id: m.id, to: lead.phoneNorm, template: t?.metaName ?? null });
  return { id: m.id, phoneId: cfg.waPhoneId, token, payload: { messaging_product: 'whatsapp', to: lead.phoneNorm, ...message } };
}
export async function deliver(p: { phoneId: string; token: string; payload: unknown }): Promise<{ waId?: string; error?: string }> {
  try {
    const res = await fetch(`${GRAPH}/${p.phoneId}/messages`, { method: 'POST', headers: { authorization: `Bearer ${p.token}`, 'content-type': 'application/json' }, body: JSON.stringify(p.payload), signal: AbortSignal.timeout(15000) });
    const j = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    return res.ok && j.messages?.[0]?.id ? { waId: j.messages[0].id } : { error: (j.error?.message ?? `WhatsApp answered ${res.status}`).slice(0, 300) };
  } catch {
    return { error: 'WhatsApp could not be reached. Check the chat before sending again.' };
  }
}
export async function finish(tx: Tx, ctx: SessionContext, id: string, r: { waId?: string; error?: string }) {
  const [m] = await tx.update(crmMessages).set(r.waId ? { waId: r.waId, status: 'sent' } : { status: 'failed', error: r.error }).where(and(eq(crmMessages.companyId, ctx.companyId), eq(crmMessages.id, id))).returning({ leadId: crmMessages.leadId });
  if (!r.waId && m) await release(tx, ctx.companyId, id);
  if (r.waId && m) {
    const [lead] = await tx.select().from(crmLeads).where(eq(crmLeads.id, m.leadId));
    await touched(tx, lead);
  }
  return { sent: !!r.waId, error: r.error ?? null };
}

const RANK = ['queued', 'sent', 'delivered', 'read'];
type Hook = { entry?: { changes?: { value?: { metadata?: { phone_number_id?: string }; contacts?: { wa_id?: string; profile?: { name?: string } }[]; messages?: { id: string; from: string; type: string; text?: { body?: string }; button?: { text?: string } }[]; statuses?: { id: string; status: string; errors?: { title?: string }[]; pricing?: { billable?: boolean; category?: string } }[] } }[] }[] };

/** Is this webhook call really from the company's Meta app? */
export async function signedByMeta(tx: Tx, companyId: string, raw: string, header: string | null) {
  const cfg = await settings(tx, companyId);
  if (!cfg.waAppSecret || !header) return false;
  const secret = unseal<string>(cfg.waAppSecret, await tokenKey());
  return !!secret && same(header, `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
}
/** Messages buyers sent, and delivery ticks of ours. A number we do not know becomes a new lead. */
export async function receive(tx: Tx, ctx: SessionContext, hook: Hook) {
  const cfg = await settings(tx, ctx.companyId);
  for (const v of (hook.entry ?? []).flatMap((e) => e.changes ?? []).map((c) => c.value)) {
    if (!v || v.metadata?.phone_number_id !== cfg.waPhoneId) continue;
    for (const m of v.messages ?? []) {
      const [seen] = await tx.select({ id: crmMessages.id }).from(crmMessages).where(and(eq(crmMessages.companyId, ctx.companyId), eq(crmMessages.waId, m.id)));
      if (seen) continue; // Meta sends the same event again when it is not sure we got it.
      const [known] = await tx.select({ id: crmLeads.id }).from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.phoneNorm, m.from)));
      const id = known?.id ?? (await capture(tx, ctx, { name: v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? '', phone: m.from, source: 'WhatsApp' }))?.id;
      if (!id) continue;
      const body = (m.text?.body ?? m.button?.text ?? `[${m.type}] Open WhatsApp on the phone to see it`).slice(0, 4000);
      await tx.insert(crmMessages).values({ companyId: ctx.companyId, leadId: id, direction: 'in', body, status: 'received', waId: m.id }).onConflictDoNothing();
      await tx.update(crmLeads).set({ updatedAt: new Date() }).where(eq(crmLeads.id, id));
    }
    for (const s of v.statuses ?? []) {
      const [m] = await tx.select().from(crmMessages).where(and(eq(crmMessages.companyId, ctx.companyId), eq(crmMessages.waId, s.id)));
      if (m && s.status !== 'failed' && s.pricing) await settle(tx, ctx.companyId, m.id, s.pricing);
      if (m && s.status === 'failed') await release(tx, ctx.companyId, m.id);
      // Ticks can arrive out of order: never go back from read to delivered.
      if (m && (s.status === 'failed' || RANK.indexOf(s.status) > RANK.indexOf(m.status))) await tx.update(crmMessages).set({ status: s.status, error: s.errors?.[0]?.title ?? null }).where(eq(crmMessages.id, m.id));
    }
  }
}

/** Buyers with messages, newest first, and the open conversation. */
export async function inbox(tx: Tx, ctx: SessionContext, leadId?: string) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager');
  const cfg = await settings(tx, ctx.companyId);
  const at = sql<string>`max(${crmMessages.at})`;
  const chats = await tx.select({ id: crmLeads.id, name: crmLeads.name, phone: crmLeads.phone, at, unread: sql<number>`(count(*) filter (where ${crmMessages.direction} = 'in' and ${crmMessages.readAt} is null))::int`, last: sql<string>`(array_agg(${crmMessages.body} order by ${crmMessages.at} desc))[1]` })
    .from(crmMessages).innerJoin(crmLeads, eq(crmLeads.id, crmMessages.leadId)).where(and(eq(crmMessages.companyId, ctx.companyId), await leadScope(tx, ctx, me))).groupBy(crmLeads.id).orderBy(desc(at)).limit(100);
  const wanted = z.uuid().safeParse(leadId).success ? leadId! : chats[0]?.id;
  const [lead] = wanted ? await tx.select({ id: crmLeads.id, name: crmLeads.name, phone: crmLeads.phone }).from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.id, wanted), await leadScope(tx, ctx, me))) : [];
  const messages = lead ? (await tx.select().from(crmMessages).where(eq(crmMessages.leadId, lead.id)).orderBy(desc(crmMessages.at)).limit(200)).reverse() : [];
  const last = lead ? await lastIn(tx, lead.id) : null;
  return { boss: isBoss(me), connected: !!cfg.waPhoneId, credits: await creditUse(tx, ctx.companyId), chats, lead: lead ?? null, messages, freeText: !!last && Date.now() - last.getTime() < DAY, templates: await templates(tx, ctx) };
}
export type Inbox = Awaited<ReturnType<typeof inbox>>;
export async function markRead(tx: Tx, ctx: SessionContext, raw: { leadId: string }) {
  const lead = await lockLead(tx, ctx, await myRole(tx, ctx), z.uuid().parse(raw.leadId));
  await tx.update(crmMessages).set({ readAt: new Date() }).where(and(eq(crmMessages.leadId, lead.id), eq(crmMessages.direction, 'in'), isNull(crmMessages.readAt)));
  return { ok: true as const };
}
export const unreadFor = async (tx: Tx, ctx: SessionContext) =>
  (await tx.select({ n: sql<number>`count(distinct ${crmMessages.leadId})::int` }).from(crmMessages).innerJoin(crmLeads, eq(crmLeads.id, crmMessages.leadId)).where(and(eq(crmMessages.companyId, ctx.companyId), eq(crmMessages.direction, 'in'), isNull(crmMessages.readAt), eq(crmLeads.ownerId, ctx.membershipId), leadAccess(await myAccess(tx, ctx)))))[0].n;
