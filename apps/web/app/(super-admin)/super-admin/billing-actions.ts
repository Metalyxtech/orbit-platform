'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { audit } from '@orbit/core';
import { getDb } from '@orbit/core/next';
import { withTenant, type Tx } from '@orbit/db';
import { endFreePeriodOn, extendFreePeriod, markPaymentsSeen, saveBillingSettings, stopFreePeriod } from '@/billing/admin';
import { asCurrency } from '@/billing/plans';
import { billingSettings } from '@/billing/state';
import { companyIndustry } from '@orbit/core';
import { crmCurrencyChanged } from '@/crm/admin';
import { requireSuperAdmin } from './guard';
import { addCompanyAdmin, createCompany, readNewCompanyForm } from './new-company';

/** Super Admin > Add company. Errors come back on the form's URL. */
export async function createCompanyAction(form: FormData) {
  const userId = await requireSuperAdmin();
  const db = await getDb();
  let id: string;
  const type = form.get('industry') === 'production' ? '&type=production' : '';
  try {
    id = await createCompany(db, userId, readNewCompanyForm(form));
  } catch (err) {
    const msg = err instanceof z.ZodError ? (err.issues[0]?.message ?? 'Check the form') : err instanceof Error && !('code' in err) ? err.message : 'Could not add the company. Try again.';
    redirect(`/super-admin/companies/new?error=${encodeURIComponent(msg)}${type}`);
  }
  revalidatePath('/super-admin', 'layout');
  redirect(`/super-admin/companies/${id}?added=1`);
}

/** Company page > Company admins: adds a second admin with the same access as the first (max 2). */
export async function addCompanyAdminAction(companyId: string, form: FormData) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  const db = await getDb();
  const v = (k: string) => String(form.get(k) ?? '');
  try {
    await withTenant(db, { companyId: id, userId }, async (tx) => {
      const m = await addCompanyAdmin(tx, id, { name: v('name'), email: v('email'), title: v('title') || undefined });
      await audit(tx, {
        companyId: id,
        actorId: null,
        action: 'membership.add_admin',
        entity: 'memberships',
        entityId: m,
        data: { summary: [`${v('email').trim().toLowerCase()} made company admin by SteelConnect360`] },
      });
    });
  } catch (err) {
    const msg = err instanceof z.ZodError ? (err.issues[0]?.message ?? 'Check the form') : err instanceof Error && !('code' in err) ? err.message : 'Could not add the admin. Try again.';
    redirect(`/super-admin/companies/${id}?adminError=${encodeURIComponent(msg)}`);
  }
  revalidatePath('/super-admin', 'layout');
  redirect(`/super-admin/companies/${id}?adminAdded=1`);
}

/** Company page > Billing: currency (India ₹ / abroad $), plans released or hidden, trial days. */
export async function setCompanyBillingAction(companyId: string, form: FormData) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  const db = await getDb();
  try {
  await withTenant(db, { companyId: id, userId }, async (tx) => {
    // The free period is set in its own box (end date, extend, stop); this form keeps it as it is.
    const cur = await billingSettings(tx, id);
    const crm = (await companyIndustry(tx, id)) === 'realestate';
    if (!crm && form.get('currency') === 'AED') throw new Error('Dirhams are for CRM clients only');
    const s = await saveBillingSettings(tx, id, {
      currency: asCurrency(String(form.get('currency') ?? '')),
      showPlans: !crm && form.get('showPlans') !== 'hide',
      trialDays: form.get('trialDays') === null ? cur.trialDays : Number(form.get('trialDays')),
    });
    if (crm && s.currency !== cur.currency) await crmCurrencyChanged(tx, id, s.currency, cur.currency);
    await audit(tx, {
      companyId: id,
      actorId: null,
      action: 'billing.settings',
      entity: 'company_billing',
      entityId: id,
      data: { summary: [`Billing set by SteelConnect360: ${s.currency}, plans ${s.showPlans ? 'released' : 'hidden'}, ${s.trialDays}-day trial`] },
    });
  });
  } catch (err) {
    if (!(err instanceof Error) || 'code' in err || err.cause) throw err;
    redirect(`/super-admin/companies/${id}?freeError=${encodeURIComponent(err.message)}`);
  }
  revalidatePath('/super-admin', 'layout');
}

/** Release or hide the plans in one click (Subscriptions page). */
export async function setPlansShownAction(companyId: string, showPlans: boolean) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  const db = await getDb();
  await withTenant(db, { companyId: id, userId }, async (tx) => {
    if (showPlans && (await companyIndustry(tx, id)) === 'realestate') throw new Error('A CRM company has its own plan, not these');
    const cur = await billingSettings(tx, id);
    await saveBillingSettings(tx, id, { ...cur, showPlans });
    await audit(tx, { companyId: id, actorId: null, action: 'billing.settings', entity: 'company_billing', entityId: id, data: { summary: [`Plans ${showPlans ? 'released' : 'hidden'} by SteelConnect360`] } });
  });
  revalidatePath('/super-admin', 'layout');
}

/** Payment confirmations for these companies have been seen; the badge clears. */
export async function markPaymentsSeenAction(companyIds: string[]) {
  const userId = await requireSuperAdmin();
  const ids = z.array(z.uuid()).max(500).parse(companyIds);
  const db = await getDb();
  for (const id of ids) await withTenant(db, { companyId: id, userId }, (tx) => markPaymentsSeen(tx, id));
  revalidatePath('/super-admin', 'layout');
}

/** Gives a company more free days (from today if its free period has already ended). */
export async function extendFreePeriodAction(companyId: string, days: number | FormData) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  const n = z.coerce.number().int().min(1).max(365).parse(days instanceof FormData ? days.get('days') : days);
  const db = await getDb();
  await withTenant(db, { companyId: id, userId }, async (tx) => {
    const end = await extendFreePeriod(tx, id, n);
    await audit(tx, {
      companyId: id,
      actorId: null,
      action: 'billing.free_period',
      entity: 'company_billing',
      entityId: id,
      data: { summary: [`Free period extended by ${n} days by SteelConnect360, now until ${end.toISOString().slice(0, 10)}`] },
    });
  });
  revalidatePath('/super-admin', 'layout');
}

/** Free period box: what was asked (end date, or stop now), then back to the company page with the result. */
async function changeFreePeriod(companyId: string, change: (tx: Tx, id: string) => Promise<Date>, say: (end: Date) => string) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  const db = await getDb();
  let error: string | null = null;
  try {
    await withTenant(db, { companyId: id, userId }, async (tx) => {
      const end = await change(tx, id);
      await audit(tx, { companyId: id, actorId: null, action: 'billing.free_period', entity: 'company_billing', entityId: id, data: { summary: [say(end)] } });
    });
  } catch (err) {
    error = err instanceof z.ZodError ? 'Choose a valid date.' : err instanceof Error && !('code' in err) ? err.message : 'Could not change the free period. Try again.';
  }
  revalidatePath('/super-admin', 'layout');
  if (error) redirect(`/super-admin/companies/${id}?freeError=${encodeURIComponent(error)}#billing`);
}

/** Free period ends on the chosen date (end of that day). */
export async function setFreePeriodEndAction(companyId: string, form: FormData) {
  const date = String(form.get('endsOn') ?? '');
  await changeFreePeriod(companyId, (tx, id) => endFreePeriodOn(tx, id, date), (end) => `Free period set by SteelConnect360 to end on ${end.toISOString().slice(0, 10)}`);
}

/** Ends the free period now. */
export async function stopFreePeriodAction(companyId: string) {
  await changeFreePeriod(companyId, (tx, id) => stopFreePeriod(tx, id), () => 'Free period stopped by SteelConnect360');
}
