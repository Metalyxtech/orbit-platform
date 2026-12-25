import { z } from 'zod';
import { companyPortalOn } from '@orbit/core/plan-portals';
import { runAsSystem } from '@orbit/core/next';
import { isTestLead, leadRecords, readLeadFields } from '../config';
import { MARKETS } from '../market';
import { crmProjects } from '@orbit/db';
import { and, asc, eq } from 'drizzle-orm';
import { capture } from './leads';
import { PORTAL, settings } from './shared';
import { siteByKey, siteLead, siteTested } from './portals';
import { receive, same, signedByMeta, verifyToken } from './whatsapp';

// The CRM's open doors: calls that arrive without a signed-in person. Each one proves itself first
// (the company's secret key, or Meta's signature); the public enquiry page is limited by address.

const MAX_AT_ONCE = 100;
export type Result = { status: number; body: Record<string, unknown> | string };
const NO: Result = { status: 404, body: { ok: false, error: 'Unknown address or key' } };

// Best effort, per server instance: one address cannot flood a company with leads.
const hits = new Map<string, number[]>();
export function tooMany(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > max;
}
/** Runs for a company that has the CRM; anything else looks like a wrong address. */
async function forCompany<T>(companyId: string, fn: Parameters<typeof runAsSystem<T>>[2]): Promise<T | null> {
  if (!z.uuid().safeParse(companyId).success) return null;
  try {
    return await runAsSystem(companyId, crypto.randomUUID(), async (tx, ctx) => ((await companyPortalOn(tx, companyId, PORTAL)) ? fn(tx, ctx) : null)) as T | null;
  } catch (err) {
    if (/not found or not active/.test(String(err))) return null;
    throw err;
  }
}

/**
 * Leads from a website, a property site, Google Ads, Zapier... in whatever field names they use.
 * The key is the company's lead key, or a property site's own key (which says where the lead is from).
 */
export async function captureLead(companyId: string, key: string | null, body: unknown, source: string | null): Promise<Result> {
  const records = leadRecords(body);
  const given = key ?? (typeof records[0]?.google_key === 'string' ? records[0].google_key : '');
  if (tooMany(`lead:${companyId}`, 300, 60_000)) return { status: 429, body: { ok: false, error: 'Too many leads at once. Try again in a minute.' } };
  if (records.length > MAX_AT_ONCE) return { status: 413, body: { ok: false, error: `Send at most ${MAX_AT_ONCE} leads at a time` } };
  const r = await forCompany<Result>(companyId, async (tx, ctx) => {
    if (!given) return NO;
    const site = await siteByKey(tx, companyId, given);
    if (!site && !same(given, (await settings(tx, companyId)).leadSecret)) return NO;
    // Someone opened the address in a browser to see if it is right.
    if (!records.length || (records.length === 1 && !Object.keys(records[0]).length)) return { status: 200, body: { ok: true, ready: true, message: 'This address works. Send leads here.' } };
    const done: { lead: string; repeat: boolean }[] = [];
    let tests = 0;
    for (const raw of records) {
      const f = readLeadFields(raw);
      // Google's "Send test data" button, or a site's first test: answer yes without making a lead.
      if (site ? site.state !== 'connected' && isTestLead(raw, f.name) : raw.is_test === true || raw.is_test === 'true') {
        tests++;
        if (site) await siteTested(tx, site, !!MARKETS.india.phone(f.phone), raw);
        continue;
      }
      const got = site ? await siteLead(tx, ctx, site, f, raw) : await capture(tx, ctx, { ...f, source: f.source || source || 'Website' });
      if (got) done.push({ lead: got.id, repeat: got.repeat });
    }
    if (records.length > 1) return { status: 200, body: { ok: true, saved: done.length, tests, skipped: records.length - done.length - tests } };
    if (tests) return { status: 200, body: { ok: true, test: true } };
    if (!done.length) return { status: 422, body: { ok: false, error: 'No valid phone number found. Send at least name and phone.' } };
    return { status: 200, body: { ok: true, ...done[0] } };
  });
  return r ?? NO;
}

/** The public enquiry page: the company's name and projects, or null. */
export const enquiryPage = (companyId: string) =>
  forCompany(companyId, async (tx, ctx) => ({ company: ctx.companyName, projects: (await tx.select({ name: crmProjects.name }).from(crmProjects).where(and(eq(crmProjects.companyId, companyId), eq(crmProjects.active, true), eq(crmProjects.isSample, false))).orderBy(asc(crmProjects.name))).map((p) => p.name) }));
export async function submitEnquiry(companyId: string, ip: string, raw: { name: string; phone: string; email?: string; project?: string; requirement?: string }) {
  if (tooMany(`enq:${ip}`, 5, 3600_000) || tooMany(`enqc:${companyId}`, 60, 60_000)) return { ok: false as const, error: 'We already have your enquiry. Someone will call you soon.' };
  const v = z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().max(40), email: z.string().trim().max(200).optional(), project: z.string().trim().max(120).optional(), requirement: z.string().trim().max(500).optional() }).safeParse(raw);
  if (!v.success) return { ok: false as const, error: 'Please enter your name and mobile number.' };
  const got = await forCompany(companyId, (tx, ctx) => capture(tx, ctx, { ...v.data, source: 'Website' }));
  return got ? { ok: true as const } : { ok: false as const, error: 'Please enter a valid mobile number.' };
}

/** Meta checks the webhook address once, when it is saved. */
export async function verifyWebhook(companyId: string, mode: string | null, token: string | null, challenge: string | null): Promise<Result> {
  if (mode !== 'subscribe' || !token || !challenge) return NO;
  return (await forCompany<Result>(companyId, async (tx) => (same(token, verifyToken((await settings(tx, companyId)).leadSecret)) ? { status: 200, body: challenge } : NO))) ?? NO;
}
export async function whatsappEvent(companyId: string, raw: string, signature: string | null): Promise<Result> {
  const r = await forCompany<Result>(companyId, async (tx, ctx) => {
    if (!(await signedByMeta(tx, companyId, raw, signature))) return { status: 401, body: { ok: false } };
    await receive(tx, ctx, JSON.parse(raw));
    return { status: 200, body: { ok: true } };
  });
  return r ?? NO;
}
