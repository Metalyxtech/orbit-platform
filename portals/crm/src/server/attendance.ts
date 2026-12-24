import { and, asc, desc, eq, gte, lt } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@orbit/core';
import { companyKey, presignUpload } from '@orbit/core/aws';
import { crmCheckins, crmSites, type Tx } from '@orbit/db';
import { placeOf } from '../config';
import { myRole, settings, team, today, zoned } from './shared';

export const SELFIE = { maxBytes: 600 * 1024, type: 'image/jpeg' };
const input = z.object({
  at: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(1e6) }).nullable(),
  size: z.number().int().positive().max(SELFIE.maxBytes, 'The photo is too large').nullable(),
});

/**
 * Selfie check-in, step 1: works out the place and returns the photo's upload link. The time is the
 * server's, not the phone's. It counts once the photo is uploaded (confirm).
 */
export async function start(tx: Tx, ctx: SessionContext, raw: z.input<typeof input>) {
  const v = input.parse(raw);
  const cfg = await settings(tx, ctx.companyId);
  if (cfg.selfieRequired && !v.size) throw new Error('Take your selfie to check in');
  const day = today(ctx);
  const [had] = await tx.select().from(crmCheckins).where(and(eq(crmCheckins.companyId, ctx.companyId), eq(crmCheckins.membershipId, ctx.membershipId), eq(crmCheckins.day, day))).for('update');
  if (had?.confirmed) throw new Error('You are already checked in today');
  const p = placeOf(v.at, await tx.select().from(crmSites).where(eq(crmSites.companyId, ctx.companyId)));
  const now = new Date();
  const selfieKey = v.size ? companyKey(ctx.companyId, PORTAL_DIR, 'checkins', day, `${ctx.membershipId}.jpg`) : null;
  const row = {
    inAt: now, lat: v.at?.lat ?? null, lng: v.at?.lng ?? null, accuracyM: v.at ? Math.round(v.at.accuracy) : null, place: p.place, siteName: p.siteName, distanceM: p.distance,
    late: now.getTime() > zoned(day, cfg.workStart, ctx.timezone).getTime() + cfg.graceMinutes * 60000, selfieKey, confirmed: !v.size,
  };
  const [r] = await tx.insert(crmCheckins).values({ ...row, companyId: ctx.companyId, membershipId: ctx.membershipId, day }).onConflictDoUpdate({ target: [crmCheckins.companyId, crmCheckins.membershipId, crmCheckins.day], set: row }).returning({ id: crmCheckins.id });
  return { id: r.id, url: selfieKey ? await presignUpload(selfieKey, SELFIE.type, v.size!, { maxBytes: SELFIE.maxBytes, types: [SELFIE.type] }) : null };
}
const PORTAL_DIR = 'crm';

export async function confirm(tx: Tx, ctx: SessionContext, raw: { id: string }) {
  const [r] = await tx.update(crmCheckins).set({ confirmed: true }).where(and(eq(crmCheckins.id, z.uuid().parse(raw.id)), eq(crmCheckins.companyId, ctx.companyId), eq(crmCheckins.membershipId, ctx.membershipId))).returning({ place: crmCheckins.place });
  if (!r) throw new Error('Check-in not found');
  return r;
}
export async function checkOut(tx: Tx, ctx: SessionContext) {
  const [r] = await tx.update(crmCheckins).set({ outAt: new Date() }).where(and(eq(crmCheckins.companyId, ctx.companyId), eq(crmCheckins.membershipId, ctx.membershipId), eq(crmCheckins.day, today(ctx)), eq(crmCheckins.confirmed, true))).returning({ id: crmCheckins.id });
  if (!r) throw new Error('Check in first');
  return { ok: true as const };
}

const seesTeam = (me: string) => me === 'manager' || me === 'hr' || me === 'admin';

/** My month, and the team's day for managers and HR. */
export async function overview(tx: Tx, ctx: SessionContext, wanted?: string) {
  const me = await myRole(tx, ctx);
  const cfg = await settings(tx, ctx.companyId);
  const now = today(ctx);
  const day = wanted && /^\d{4}-\d{2}-\d{2}$/.test(wanted) && !Number.isNaN(Date.parse(wanted)) && wanted <= now ? wanted : now;
  const mine = await tx.select().from(crmCheckins).where(and(eq(crmCheckins.companyId, ctx.companyId), eq(crmCheckins.membershipId, ctx.membershipId), eq(crmCheckins.confirmed, true), gte(crmCheckins.day, `${now.slice(0, 7)}-01`))).orderBy(desc(crmCheckins.day));
  const view = (c: typeof crmCheckins.$inferSelect) => ({ id: c.id, day: c.day, inAt: c.inAt, outAt: c.outAt, place: c.place, siteName: c.siteName, distanceM: c.distanceM, late: c.late, selfie: !!c.selfieKey, lat: c.lat, lng: c.lng });
  let people: { id: string; name: string; row: ReturnType<typeof view> | null }[] | null = null;
  if (seesTeam(me)) {
    const rows = await tx.select().from(crmCheckins).where(and(eq(crmCheckins.companyId, ctx.companyId), eq(crmCheckins.day, day), eq(crmCheckins.confirmed, true))).orderBy(asc(crmCheckins.inAt));
    people = (await team(tx, ctx)).map((p) => ({ id: p.id, name: p.name, row: rows.filter((r) => r.membershipId === p.id).map(view)[0] ?? null }));
  }
  const sites = (await tx.select({ name: crmSites.name }).from(crmSites).where(eq(crmSites.companyId, ctx.companyId))).map((s) => s.name);
  return { me, day, now, sites, workStart: cfg.workStart, selfieRequired: cfg.selfieRequired, today: mine.filter((m) => m.day === now).map(view)[0] ?? null, mine: mine.map(view), people };
}
export type Attendance = Awaited<ReturnType<typeof overview>>;

/** The photo of a check-in: only the person, their managers and HR may open it. */
export async function selfieKey(tx: Tx, ctx: SessionContext, id: string) {
  const [r] = await tx.select().from(crmCheckins).where(and(eq(crmCheckins.companyId, ctx.companyId), eq(crmCheckins.id, id), eq(crmCheckins.confirmed, true)));
  if (!r || (r.membershipId !== ctx.membershipId && !seesTeam(await myRole(tx, ctx)))) return null;
  return r.selfieKey;
}

/** Check-ins of one month for the Excel download. */
export async function monthRows(tx: Tx, ctx: SessionContext) {
  const me = await myRole(tx, ctx);
  const from = `${today(ctx).slice(0, 7)}-01`;
  const next = new Date(Date.parse(from) + 32 * 864e5).toISOString().slice(0, 8) + '01';
  const rows = await tx.select().from(crmCheckins).where(and(eq(crmCheckins.companyId, ctx.companyId), eq(crmCheckins.confirmed, true), gte(crmCheckins.day, from), lt(crmCheckins.day, next), seesTeam(me) ? undefined : eq(crmCheckins.membershipId, ctx.membershipId))).orderBy(asc(crmCheckins.day));
  const who = new Map((await team(tx, ctx)).map((p) => [p.id, p.name]));
  const time = (d: Date | null) => (d ? d.toLocaleTimeString('en-GB', { timeZone: ctx.timezone, hour: '2-digit', minute: '2-digit' }) : '');
  return rows.map((r) => ({ name: who.get(r.membershipId) ?? 'Former member', day: r.day, in: time(r.inAt), out: time(r.outAt), late: r.late, place: r.place === 'onsite' ? (r.siteName ?? '') : r.place === 'away' ? 'Away' : 'Not known' }));
}
