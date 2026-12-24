'use server';
import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { audit, companyIndustry } from '@orbit/core';
import { getDb } from '@orbit/core/next';
import { companies, withTenant, type Tx } from '@orbit/db';
import { planLabel } from '@orbit/portal-crm/packages';
import { admin, credits, platform, portals, whatsapp } from '@orbit/portal-crm/server';
import { money } from '@/billing/plans';
import { setCrmPlan } from '@/crm/admin';
import { requireSuperAdmin } from '../guard';
import { createCompany, readNewCompanyForm } from '../new-company';

type Result = { ok: true } | { ok: false; error: string };
const words = (err: unknown) => (err instanceof z.ZodError ? (err.issues[0]?.message ?? 'Check the form') : err instanceof Error && !('code' in err) && !(err.cause as { code?: string } | undefined)?.code ? err.message : 'Could not save. Try again.');
type Company = typeof companies.$inferSelect;

/** One change to one CRM client, written to that company's own history. */
async function change(companyId: string, action: string, fn: (tx: Tx, c: Company) => Promise<string>): Promise<Result> {
  const userId = await requireSuperAdmin();
  try {
    const id = z.uuid().parse(companyId);
    const db = await getDb();
    const [c] = await db.select().from(companies).where(eq(companies.id, id));
    if (!c) throw new Error('Company not found');
    await withTenant(db, { companyId: id, userId }, async (tx) => {
      if ((await companyIndustry(tx, id)) !== 'realestate') throw new Error('This company does not use the CRM');
      const summary = await fn(tx, c);
      await audit(tx, { companyId: id, actorId: null, action, entity: 'companies', entityId: id, data: { summary: [`${summary} (by SteelConnect360)`] } });
    });
  } catch (err) {
    return { ok: false, error: words(err) };
  }
  revalidatePath('/super-admin', 'layout');
  return { ok: true };
}

export async function saveCrmPlanAction(companyId: string, v: Parameters<typeof setCrmPlan>[2]) {
  return change(companyId, 'crm.plan', async (tx) => {
    const p = await setCrmPlan(tx, companyId, v);
    const price = [p.monthly && `${money(p.monthly, p.currency)} a month`, p.yearly && `${money(p.yearly, p.currency)} a year`].filter(Boolean).join(' or ');
    return `${planLabel(p)}, ${p.listed ? 'listed price' : 'special price'} ${price || 'not agreed yet'}`;
  });
}
export async function saveCrmOptionsAction(companyId: string, v: Parameters<typeof admin.saveSettings>[2]) {
  return change(companyId, 'crm.options', async (tx, c) => {
    await admin.saveSettings(tx, platform.platformCtx(c), v);
    return 'CRM set-up options changed';
  });
}
export async function addCrmSiteAction(companyId: string, v: { site: string; name?: string }) {
  return change(companyId, 'crm.site_add', async (tx, c) => {
    await portals.add(tx, platform.platformCtx(c), v);
    return `Property site added: ${v.name || v.site}`;
  });
}
export async function loadCrmSampleAction(companyId: string) {
  return change(companyId, 'crm.sample', async (tx, c) => {
    await admin.loadSample(tx, platform.platformCtx(c));
    return 'Sample data added';
  });
}

export async function connectCrmWhatsAppAction(companyId: string, v: Parameters<typeof whatsapp.connect>[2]) {
  return change(companyId, 'crm.whatsapp', async (tx, c) => {
    await whatsapp.connect(tx, platform.platformCtx(c), v);
    return 'WhatsApp number connected, paid by SteelConnect360';
  });
}
export async function disconnectCrmWhatsAppAction(companyId: string) {
  return change(companyId, 'crm.whatsapp', async (tx, c) => {
    await whatsapp.disconnect(tx, platform.platformCtx(c));
    return 'WhatsApp number disconnected';
  });
}
export async function saveCrmCreditsAction(companyId: string, amount: number | null) {
  return change(companyId, 'crm.credits', async (tx) => {
    const n = z.number('Enter a whole number').int('Enter a whole number').min(0).max(1_000_000).nullable().parse(amount);
    await credits.setCredits(tx, companyId, n);
    return n === null ? 'WhatsApp messages a month: as in the plan' : `WhatsApp messages a month: ${n}`;
  });
}

/** Add company, with its set-up options, in one go. */
export async function createCrmCompanyAction(form: FormData): Promise<{ error: string }> {
  const userId = await requireSuperAdmin();
  form.set('industry', 'realestate');
  form.set('portals', 'estatedesk');
  let id: string;
  try {
    const n = (k: string) => (String(form.get(k) ?? '').trim() ? Number(form.get(k)) : null);
    const options = { workStart: String(form.get('workStart') || '09:30'), graceMinutes: n('graceMinutes') ?? 15, discountLimit: n('discountLimit') ?? 2, selfieRequired: form.get('selfieRequired') === 'on', autoAssign: form.get('autoAssign') === 'on' };
    const special = form.get('price') === 'special' ? { monthly: n('monthly'), yearly: n('yearly'), note: String(form.get('note') ?? '') } : null;
    const sample = form.get('sample') === 'on';
    id = await createCompany(await getDb(), userId, readNewCompanyForm(form), async (tx, c) => {
      if (special) await setCrmPlan(tx, c.id, { people: Number(form.get('crmPeople')), sites: String(form.get('crmSites') ?? '').split('.').filter(Boolean).length, price: 'special', ...special });
      await admin.saveSettings(tx, platform.platformCtx(c), options);
      if (sample) await admin.loadSample(tx, platform.platformCtx(c));
    });
  } catch (err) {
    return { error: words(err) };
  }
  revalidatePath('/super-admin', 'layout');
  redirect(`/super-admin/crm/companies/${id}?added=1`);
}
