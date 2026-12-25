import { and, asc, count, eq, gte, max } from 'drizzle-orm';
import type { SessionContext } from '@orbit/core';
import { crmLeads, crmPortals, crmProjects, crmSettings, type Tx } from '@orbit/db';
import { siteStatus } from '../config';
import { creditUse } from './credits';
import { verifyToken } from './whatsapp';
import { marketOf, notReady, settings, SYSTEM } from './shared';

// What SteelConnect360's Super Admin sees and sets for a CRM client. Never a buyer's details, and never
// a client's keys: those stay inside the company.

/** Acts for the platform inside one company, with the CRM admin's rights. */
export const platformCtx = (c: { id: string; name: string; timezone: string }) => ({ companyId: c.id, companyName: c.name, timezone: c.timezone, membershipId: SYSTEM, role: 'company_admin' }) as unknown as SessionContext;

/** started: there is a project, real or sample. */
const NOTHING = { projects: 0, started: false, leads: 0, recent: 0, lastLead: null as Date | null, sites: [] as PlatformSite[] };
export interface PlatformSite { id: string; site: string; name: string; state: string; label: string; tone: ReturnType<typeof siteStatus>['tone']; attention?: string; leads: number; lastAt: Date | null }

/** How far a client is with the CRM. Before its migrations: nothing yet. */
export async function platformUsage(tx: Tx, companyId: string): Promise<typeof NOTHING> {
  const safe = async <T>(fallback: T, fn: (sp: Tx) => Promise<T>) => {
    try {
      return await tx.transaction((sp) => fn(sp as unknown as Tx));
    } catch (err) {
      if (notReady(err)) return fallback;
      throw err;
    }
  };
  const real = and(eq(crmLeads.companyId, companyId), eq(crmLeads.isSample, false));
  const used = await safe({ projects: 0, started: false, leads: 0, recent: 0, lastLead: null as Date | null }, async (sp) => {
    const projects = await sp.select({ isSample: crmProjects.isSample }).from(crmProjects).where(eq(crmProjects.companyId, companyId));
    const [l] = await sp.select({ n: count(), last: max(crmLeads.createdAt) }).from(crmLeads).where(real);
    const [r] = await sp.select({ n: count() }).from(crmLeads).where(and(real, gte(crmLeads.createdAt, new Date(Date.now() - 30 * 864e5))));
    return { projects: projects.filter((p) => !p.isSample).length, started: projects.length > 0, leads: l.n, recent: r.n, lastLead: l.last };
  });
  const sites = await safe([] as PlatformSite[], async (sp) =>
    (await sp.select().from(crmPortals).where(eq(crmPortals.companyId, companyId)).orderBy(asc(crmPortals.createdAt), asc(crmPortals.name))).map((s) => ({ id: s.id, site: s.site, name: s.name, state: s.state, ...siteStatus(s), leads: s.leads, lastAt: s.lastAt })));
  return { ...used, sites };
}

/**
 * The company moved between India and the UAE: taxes start again from that country's rates. Not once it has
 * projects, whose prices would silently turn from one currency into the other.
 */
export async function marketChanged(tx: Tx, companyId: string) {
  const [p] = await tx.select({ n: count() }).from(crmProjects).where(eq(crmProjects.companyId, companyId));
  if (p.n) throw new Error('This client already has projects with prices in the old currency. Remove them first (sample data too).');
  await settings(tx, companyId);
  await tx.update(crmSettings).set({ ...(await marketOf(tx, companyId)).rates, gstin: null }).where(eq(crmSettings.companyId, companyId));
}

/** The CRM's working rules, for the set-up form; null before the CRM's migration. */
export async function platformSettings(tx: Tx, companyId: string) {
  try {
    const s = await tx.transaction((sp) => settings(sp as unknown as Tx, companyId));
    return { workStart: s.workStart, graceMinutes: s.graceMinutes, selfieRequired: s.selfieRequired, autoAssign: s.autoAssign, discountLimit: s.discountLimit, holdHours: s.holdHours, gstPct: s.gstPct, stampPct: s.stampPct, regPct: s.regPct, legalName: s.legalName ?? '', gstin: s.gstin ?? '', address: s.address ?? '' };
  } catch (err) {
    if (notReady(err)) return null;
    throw err;
  }
}
export type PlatformSettings = NonNullable<Awaited<ReturnType<typeof platformSettings>>>;

/** The client's WhatsApp number and its messages this month; null before the CRM's migrations. Never its keys. */
export async function platformWhatsApp(tx: Tx, companyId: string) {
  try {
    const s = await tx.transaction((sp) => settings(sp as unknown as Tx, companyId));
    const use = await creditUse(tx, companyId);
    return use && { ...use, connected: !!s.waPhoneId, phoneId: s.waPhoneId, verifyToken: verifyToken(s.leadSecret) };
  } catch (err) {
    if (notReady(err)) return null;
    throw err;
  }
}
export type PlatformWhatsApp = NonNullable<Awaited<ReturnType<typeof platformWhatsApp>>>;
