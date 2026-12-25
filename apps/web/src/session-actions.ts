'use server';
import { eq, sql } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { companies, companyPortals, memberships, withTenant } from '@orbit/db';
import { COMPANY_COOKIE, getDb, getSession, runAction } from '@orbit/core/next';
import { setMyLanguage } from '@orbit/core/i18n-store';
import { isIndustry, requestMemberPortals, setCompanyIndustry } from '@orbit/core';
import { INDUSTRY_PORTALS } from './industry-portals';
import { saveBillingSettings } from './billing/admin';
import { TRIAL_DAYS } from './billing/plans';
import { startCrmPlan } from './crm/plan';

/** Which currency a company pays in, by country (the same rule as Super Admin > Add company). */
const COUNTRY_CURRENCY = { india: 'INR', uk: 'GBP', uae: 'AED', abroad: 'USD' } as const;
import { activeCompany } from './company-directory';
import { requestFromSignUp } from './custom/requests';
import { fileUnderCompany } from './legal/state';
import { portalModules } from './portals';

/** Portal ids ticked on a form, limited to portals that exist. */
const pickedPortals = (form: FormData) => [...new Set(form.getAll('portals').map(String))].filter((p) => portalModules[p] && !portalModules[p].manifest.custom);

/** Company chooser after sign-in: open the chosen company. */
export async function chooseCompanyAction(form: FormData) {
  await switchCompanyAction(String(form.get('companyId') ?? ''));
  redirect('/');
}

export async function switchCompanyAction(companyId: string) {
  const s = await getSession();
  if (s.state !== 'ok' || !s.companies.some((c) => c.id === companyId)) return;
  (await cookies()).set(COMPANY_COOKIE, companyId, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
}

const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  timezone: z.string().min(3).max(64),
  title: z.string().trim().max(100).optional(),
});

/** Company registration: the company and its first admin wait for Super Admin approval. */
export async function registerCompanyAction(form: FormData) {
  const s = await getSession();
  if (s.state !== 'no_company') redirect('/');
  const input = registerSchema.parse(Object.fromEntries(form));
  const industryRaw = String(form.get('industry') ?? '');
  const industry = isIndustry(industryRaw) ? industryRaw : 'manufacturing';
  const countryRaw = String(form.get('country') ?? '');
  // Dirhams are for the CRM only; a manufacturer in the UAE pays in US dollars.
  const country: keyof typeof COUNTRY_CURRENCY = countryRaw === 'uk' || countryRaw === 'abroad' ? countryRaw : countryRaw === 'uae' ? (industry === 'realestate' ? 'uae' : 'abroad') : 'india';
  const crm = industry === 'realestate';
  const page = crm ? '/crm/register' : '/register';
  // Only the chosen company type's portals.
  const portals = crm ? [...INDUSTRY_PORTALS.realestate] : pickedPortals(form).filter((p) => INDUSTRY_PORTALS[industry].includes(p));
  // A custom portal alone is fine (companies that need neither Timesheet nor Purchase).
  const custom = form.get('custom') === 'on';
  if (portals.length === 0 && !custom) redirect('/register?error=portals');
  const db = await getDb();
  if (await companyByName(input.name)) redirect(`${page}?error=exists`);
  const slug = `${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${Date.now().toString(36)}`;
  const domain = s.email.split('@')[1];
  const [company] = await db
    .insert(companies)
    .values({ name: input.name, slug, timezone: input.timezone, emailDomains: domain ? [domain] : [] })
    .returning();
  await withTenant(db, { companyId: company.id, userId: s.userId }, async (tx) => {
    const [m] = await tx
      .insert(memberships)
      .values({
        companyId: company.id,
        userId: s.userId,
        role: 'company_admin',
        title: input.title || 'Company admin',
      })
      .returning({ id: memberships.id });
    await fileUnderCompany(tx, s.userId, company.id);
    await setCompanyIndustry(tx, company.id, industry);
    // Prices and payments in the company's own currency: rupees in India, pounds in the UK, US dollars elsewhere.
    await saveBillingSettings(tx, company.id, { currency: COUNTRY_CURRENCY[country], showPlans: true, trialDays: TRIAL_DAYS });
    if (crm) await startCrmPlan(tx, company.id, { currency: COUNTRY_CURRENCY[country], trialDays: TRIAL_DAYS, people: form.get('crmPeople'), sites: form.get('crmSites') });
    const needs = crm ? String(form.get('crmNeeds') ?? '').trim() : '';
    if (needs) await requestFromSignUp(tx, { companyId: company.id, membershipId: m.id, name: s.name, details: needs, title: 'CRM: asked at sign-up' });
    // Requested portals start switched off; Super Admin switches them on when approving.
    if (portals.length) await tx.insert(companyPortals).values(portals.map((portal) => ({ companyId: company.id, portal, enabled: false })));
    if (custom) await requestFromSignUp(tx, { companyId: company.id, membershipId: m.id, name: s.name, details: String(form.get('customDetails') ?? '') });
  });
  redirect('/pending');
}

/** Company names are matched without case or extra spaces, so "Hekur contractors " finds "Hekur Contractors". */
async function companyByName(name: string) {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(companies)
    .where(sql`lower(btrim(${companies.name})) = lower(btrim(${name}))`)
    .limit(1);
  return row;
}

// The company is picked from the list of active companies; role and job title are set by the company admin.
const joinSchema = z.object({ companyId: z.uuid() });

/** Join request: a pending employee membership that the company admin approves on the Users page. */
export async function joinCompanyAction(form: FormData) {
  const s = await getSession();
  if (s.state !== 'no_company') redirect('/');
  const page = form.get('from') === 'crm' ? '/crm/register' : '/register';
  const parsed = joinSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect(`${page}?error=choose`);
  const wanted = pickedPortals(form);
  if (wanted.length === 0) redirect('/register?error=portals');
  const company = await activeCompany(parsed.data.companyId);
  if (!company) redirect(`${page}?error=not_found`);
  const db = await getDb();
  const offered = await withTenant(db, { companyId: company.id, userId: s.userId }, async (tx) => {
    const has = (await tx.select({ portal: companyPortals.portal }).from(companyPortals).where(eq(companyPortals.companyId, company.id))).map(
      (r) => r.portal,
    );
    const ok = wanted.filter((p) => has.includes(p));
    if (ok.length === 0) return false;
    const [m] = await tx
      .insert(memberships)
      .values({ companyId: company.id, userId: s.userId, role: 'employee', title: null, status: 'pending' })
      // Someone removed from this company earlier can ask to join again.
      .onConflictDoUpdate({
        target: [memberships.companyId, memberships.userId],
        set: { status: 'pending', role: 'employee', title: null, supervisorId: null },
        setWhere: sql`${memberships.status}::text = 'removed'`,
      })
      .returning({ id: memberships.id });
    if (m) await requestMemberPortals(tx, company.id, m.id, ok);
    await fileUnderCompany(tx, s.userId, company.id);
    return true;
  });
  if (!offered) redirect(`${page}?error=no_portal`);
  redirect('/pending');
}

/** The person picks their language (from the ones the company offers). */
export async function setMyLanguageAction(language: string) {
  const res = await runAction((tx, ctx) => setMyLanguage(tx, ctx, { language }), { always: true });
  return res.ok ? { ok: true as const } : { ok: false as const, error: res.error };
}
