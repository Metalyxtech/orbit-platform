'use server';
import { setCompanyTrades } from '@orbit/portal-production/server';
import { isLang, langInfo } from '@orbit/core/i18n';
import { setAllowedLanguages } from '@orbit/core/i18n-store';
import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activateRequestedPortals, audit, companyIndustry, Effects, industryName, isIndustry, newEvent, setCompanyIndustry, setMemberPortal, uuidv7 } from '@orbit/core';
import { getDb, runForCompany } from '@orbit/core/next';
import { saveManyAccess, savePersonAccess, type SaveAccess, type SaveMany } from '@/company-admin/access';
import { companies, companyPortals, memberships, withTenant } from '@orbit/db';
import { portalModules } from '@/portals';
import { confirmed, removeMembership, REMOVE_WORD } from '@/company-admin/remove-member';
import { startCrmPlan } from '@/crm/plan';
import { getCustomPlan } from '@/custom/plan';
import { hasCustomRequest } from '@/custom/requests';
import { requireSuperAdmin, setPortal } from './guard';
import { extendFreePeriod, saveBillingSettings } from '@/billing/admin';
import { TRIAL_DAYS } from '@/billing/plans';
import { billingSettings, billingStateFor, seatNote } from '@/billing/state';
import { timesheetManifest } from '@orbit/portal-timesheet/manifest';

/**
 * Approves a registered company: activates it, its first admin and every portal it asked for.
 * Companies registered before portal requests existed get the Timesheet portal.
 */
export async function approveCompanyAction(companyId: string) {
  const userId = await requireSuperAdmin();
  const db = await getDb();
  const id = z.uuid().parse(companyId);
  await db.update(companies).set({ status: 'active' }).where(eq(companies.id, id));
  await withTenant(db, { companyId: id, userId }, async (tx) => {
    const approved = await tx
      .update(memberships)
      .set({ status: 'active' })
      .where(and(eq(memberships.companyId, id), eq(memberships.status, 'pending')))
      .returning({ id: memberships.id });
    await activateRequestedPortals(tx, approved.map((m) => m.id));
    const requested = (await tx.select({ portal: companyPortals.portal }).from(companyPortals).where(eq(companyPortals.companyId, id))).map(
      (r) => r.portal,
    );
    // No portal asked for: Timesheet, unless the company signed up for a custom portal only.
    const fallback = (await hasCustomRequest(tx, id)) ? [] : [timesheetManifest.id];
    for (const portal of requested.length ? requested : fallback) await setPortal(tx, id, portal, true);
    // The free week starts at approval, not at sign-up (a company may wait days to be approved).
    const billing = await tx.transaction((sp) => billingStateFor(sp, id)).catch(() => null);
    if (billing && (billing.status === 'trial' || billing.status === 'trial_ended') && billing.trialDaysLeft < TRIAL_DAYS) {
      await tx.transaction((sp) => extendFreePeriod(sp, id, TRIAL_DAYS - billing.trialDaysLeft)).catch(() => undefined);
    }
    await audit(tx, { companyId: id, actorId: null, action: 'company.approve', entity: 'companies', entityId: id, data: { portals: requested } });
  });
  revalidatePath('/super-admin', 'layout');
}

/** Turns one portal on or off for a company. */
export async function setPortalEnabledAction(companyId: string, portal: string, enabled: boolean) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  if (!portalModules[portal]) throw new Error('Unknown portal');
  const db = await getDb();
  await withTenant(db, { companyId: id, userId }, async (tx) => {
    await setPortal(tx, id, portal, enabled);
    await audit(tx, { companyId: id, actorId: null, action: enabled ? 'portal.enable' : 'portal.disable', entity: 'company_portals', entityId: id, data: { portal } });
  });
  revalidatePath('/super-admin', 'layout');
}

/** Declines a portal a company asked for: the request is removed. Portals already on are untouched. */
export async function declineCompanyPortalAction(companyId: string, portal: string) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  const db = await getDb();
  await withTenant(db, { companyId: id, userId }, async (tx) => {
    await tx
      .delete(companyPortals)
      .where(and(eq(companyPortals.companyId, id), eq(companyPortals.portal, portal), eq(companyPortals.enabled, false)));
    await audit(tx, { companyId: id, actorId: null, action: 'portal.decline', entity: 'company_portals', entityId: id, data: { portal } });
  });
  revalidatePath('/super-admin', 'layout');
}

/**
 * Removes a person from a company after the Super Admin typed the confirmation word. Returns a
 * result instead of throwing so the dialog can show what happened.
 */
export async function removeMemberAction(companyId: string, membershipId: string, typed: string) {
  const userId = await requireSuperAdmin();
  if (!confirmed(typed)) return { ok: false as const, error: `Type ${REMOVE_WORD} to confirm.` };
  const id = z.uuid().parse(membershipId);
  const db = await getDb();
  try {
    const { summary, billing } = await withTenant(db, { companyId, userId }, async (tx) => {
      const result = await removeMembership(tx, companyId, id);
      await audit(tx, { companyId, actorId: null, action: 'membership.remove', entity: 'memberships', entityId: id, data: result });
      return { summary: result, billing: await seatNote(tx, companyId) };
    });
    // No revalidatePath here: the dialog shows the result first and refreshes the list when closed.
    return { ok: true as const, summary, billing };
  } catch (err) {
    return { ok: false as const, error: err instanceof Error && !('code' in err) ? err.message : "Couldn't remove this person. Try again." };
  }
}

/** Approves one person waiting to join a company. */
export async function approveMemberAction(companyId: string, membershipId: string) {
  const userId = await requireSuperAdmin();
  const db = await getDb();
  const id = z.uuid().parse(membershipId);
  await withTenant(db, { companyId, userId }, async (tx) => {
    await tx
      .update(memberships)
      .set({ status: 'active' })
      .where(and(eq(memberships.id, id), eq(memberships.companyId, companyId), eq(memberships.status, 'pending')));
    await activateRequestedPortals(tx, [id]);
    await audit(tx, { companyId, actorId: null, action: 'membership.approve', entity: 'memberships', entityId: id });
  });
  revalidatePath('/super-admin', 'layout');
}

/** Gives or removes one person's access to one portal (approves a requested portal too). */
export async function setMemberPortalAction(companyId: string, membershipId: string, portal: string, on: boolean) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(membershipId);
  if (!portalModules[portal]) throw new Error('Unknown portal');
  const db = await getDb();
  await withTenant(db, { companyId, userId }, async (tx) => {
    await setMemberPortal(tx, companyId, id, portal, on ? 'active' : 'off');
    await audit(tx, { companyId, actorId: null, action: on ? 'member_portal.on' : 'member_portal.off', entity: 'memberships', entityId: id, data: { portal } });
  });
  revalidatePath('/super-admin', 'layout');
}

/** Block (suspend) or unblock a company. Its people see "Access blocked" until it is unblocked. */
export async function setCompanyBlockedAction(companyId: string, blocked: boolean) {
  const userId = await requireSuperAdmin();
  const db = await getDb();
  const id = z.uuid().parse(companyId);
  const [c] = await db.select().from(companies).where(eq(companies.id, id));
  if (!c || c.status === 'pending') throw new Error('Approve the company first');
  await db.update(companies).set({ status: blocked ? 'suspended' : 'active' }).where(eq(companies.id, id));
  await withTenant(db, { companyId: id, userId }, (tx) =>
    audit(tx, { companyId: id, actorId: null, action: blocked ? 'company.block' : 'company.unblock', entity: 'companies', entityId: id }),
  );
  revalidatePath('/super-admin', 'layout');
}

/** Block or unblock one person in one company (for example a company admin). */
export async function setMemberBlockedAction(companyId: string, membershipId: string, blocked: boolean) {
  const userId = await requireSuperAdmin();
  const db = await getDb();
  const id = z.uuid().parse(membershipId);
  await withTenant(db, { companyId, userId }, async (tx) => {
    await tx
      .update(memberships)
      .set({ status: blocked ? 'disabled' : 'active' })
      .where(and(eq(memberships.id, id), eq(memberships.companyId, companyId)));
    await audit(tx, { companyId, actorId: null, action: blocked ? 'membership.block' : 'membership.unblock', entity: 'memberships', entityId: id });
  });
  revalidatePath('/super-admin', 'layout');
}

/**
 * Changes the company type (Manufacturing, Production or Real estate CRM). Portals already switched on stay on;
 * new portals, forms and subscription plans follow the new type.
 */
export async function setCompanyIndustryAction(companyId: string, industry: string) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  if (!isIndustry(industry)) throw new Error('Unknown company type');
  const db = await getDb();
  await withTenant(db, { companyId: id, userId }, async (tx) => {
    const before = await companyIndustry(tx, id);
    if (before === industry) return;
    await setCompanyIndustry(tx, id, industry);
    // Dirhams are for the CRM only.
    if (before === 'realestate') {
      const cur = await billingSettings(tx, id);
      if (cur.currency === 'AED') await saveBillingSettings(tx, id, { ...cur, currency: 'USD' });
    }
    // The CRM has its own packages: the manufacturing plans would not open it.
    if (industry === 'realestate') {
      const cur = await billingSettings(tx, id);
      // A price already agreed with this company stays; otherwise it starts on the CRM's own plan.
      if ((await getCustomPlan(tx, id))?.enabled) await saveBillingSettings(tx, id, { ...cur, showPlans: false });
      else await startCrmPlan(tx, id, { currency: cur.currency, trialDays: cur.trialDays });
      await setPortal(tx, id, 'estatedesk', true);
    }
    await audit(tx, { companyId: id, actorId: null, action: 'company.set_industry', entity: 'companies', entityId: id, data: { summary: [`Company type changed from ${industryName(before)} to ${industryName(industry)}`] } });
  });
  revalidatePath('/super-admin', 'layout');
}

export async function setStageAction(rawId: string, rawStage: 'sandbox' | 'pilot' | 'live') {
  const userId = await requireSuperAdmin();
  const companyId = z.uuid().parse(rawId);
  const stage = z.enum(['sandbox', 'pilot', 'live']).parse(rawStage);
  const db = await getDb();
  const [before] = await db.select({ stage: companies.stage }).from(companies).where(eq(companies.id, companyId));
  if (!before) throw new Error('Company not found');
  if (before.stage === stage) return;
  await db.update(companies).set({ stage }).where(eq(companies.id, companyId));
  // Stage decides who receives real email, so every change is on the company's audit trail.
  await withTenant(db, { companyId, userId }, (tx) =>
    audit(tx, { companyId, actorId: null, action: 'company.set_stage', entity: 'companies', entityId: companyId, data: { from: before.stage, to: stage } }),
  );
  revalidatePath('/super-admin', 'layout');
}

/** Sandbox reset: the company-purge Lambda deletes transactional rows and the S3 prefix. */
export async function resetSandboxAction(rawId: string) {
  const userId = await requireSuperAdmin();
  const companyId = z.uuid().parse(rawId);
  const db = await getDb();
  const [c] = await db.select().from(companies).where(eq(companies.id, companyId));
  if (!c || c.stage !== 'sandbox') throw new Error('Only sandbox companies can be reset');
  const effects = new Effects();
  const scope = { companyId, userId };
  await withTenant(db, scope, async (tx) => {
    await effects.emit(tx, newEvent('company.purge_requested', { companyId, companyStage: c.stage, requestId: uuidv7() }, { reason: 'sandbox_reset' }));
    await audit(tx, { companyId, actorId: null, action: 'company.sandbox_reset', entity: 'companies', entityId: companyId });
  });
  await effects.flush(db, scope);
  revalidatePath('/super-admin', 'layout');
}

/** Super Admin: which languages this company may offer its people (all = no limit). English is always allowed. */
export async function setAllowedLanguagesAction(companyId: string, form: FormData) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  const all = form.get('all') === '1';
  const picked = form.getAll('lang').map(String).filter(isLang);
  const db = await getDb();
  await withTenant(db, { companyId: id, userId }, async (tx) => {
    const res = await setAllowedLanguages(tx, id, all ? null : picked);
    await audit(tx, {
      companyId: id,
      actorId: null,
      action: 'company.allowed_languages',
      entity: 'companies',
      entityId: id,
      data: { summary: [res.allowed ? `Languages allowed: ${res.allowed.map((l) => langInfo(l).name).join(', ')}` : 'Languages allowed: all', `Company languages: ${res.languages.map((l) => langInfo(l).name).join(', ')}`] },
    });
  });
  revalidatePath('/super-admin', 'layout');
}

/** Company page > Trade forms: the kinds of work the company does (any mix, from either operation type). */
export async function setCompanyTradesAction(companyId: string, trades: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  const db = await getDb();
  try {
    await withTenant(db, { companyId: id, userId }, async (tx) => {
      const names = await setCompanyTrades(tx, id, trades);
      await audit(tx, {
        companyId: id,
        actorId: null,
        action: 'company.trades',
        entity: 'companies',
        entityId: id,
        data: { summary: [names.length ? `Trade forms: ${names.join(', ')}` : 'Trade forms: all of the company type'] },
        requestId: crypto.randomUUID(),
      });
    });
  } catch (err) {
    return { ok: false, error: err instanceof z.ZodError ? 'Choose trades from the list' : 'Could not save. Try again.' };
  }
  revalidatePath(`/super-admin/companies/${id}`);
  return { ok: true };
}

/** A person's page: details, portals, projects and sites, with the same rules as for the company admin. */
export async function saveCompanyPersonAction(companyId: string, input: SaveAccess) {
  await requireSuperAdmin();
  const res = await runForCompany(z.uuid().parse(companyId), (tx, ctx) => savePersonAccess(tx, ctx, input));
  if (res.ok) revalidatePath('/super-admin', 'layout');
  return res;
}
export async function saveCompanyManyAction(companyId: string, input: SaveMany) {
  await requireSuperAdmin();
  const res = await runForCompany(z.uuid().parse(companyId), (tx, ctx) => saveManyAccess(tx, ctx, input));
  if (res.ok) revalidatePath('/super-admin', 'layout');
  return res;
}
