'use server';
import { and, eq } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { audit } from '@orbit/core';
import { getDb, getSession, SUPPORT_COOKIE, SUPPORT_HOURS } from '@orbit/core/next';
import { companies, memberships, withTenant } from '@orbit/db';

// Super Admin support access: enter a company with its company admin's access, and leave again.
// The session side (what the cookie does) is in @orbit/core/next guard.ts (supportSession).

/** The signed-in Super Admin's user id (also while inside a company), or throws. */
async function requireSuperAdmin() {
  const s = await getSession();
  if (s.state === 'ok' && s.ctx.isSuperAdmin) return s.ctx.userId;
  if (s.state === 'no_company' && s.isSuperAdmin) return s.userId;
  throw new Error('Super Admin only');
}

const COOKIE = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/' };

/** Opens the company as its company admin (Company admin > Overview). */
export async function enterCompanyAction(companyId: string) {
  await enter(companyId, '/manage');
}
/** Pages Super Admin can open directly in a CRM client, to set it up. */
const CRM_PAGES = ['/estatedesk', '/estatedesk/admin/projects', '/estatedesk/admin/connect', '/estatedesk/admin/settings', '/manage/company/people'] as const;
export async function enterCrmCompanyAction(companyId: string, page: (typeof CRM_PAGES)[number]) {
  await enter(companyId, z.enum(CRM_PAGES).parse(page));
}

async function enter(companyId: string, to: string) {
  const userId = await requireSuperAdmin();
  const id = z.uuid().parse(companyId);
  const db = await getDb();
  const ok = await withTenant(db, { companyId: id, userId }, async (tx) => {
    const [admin] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(companies, eq(companies.id, memberships.companyId))
      .where(and(eq(memberships.companyId, id), eq(memberships.role, 'company_admin'), eq(memberships.status, 'active'), eq(companies.status, 'active')))
      .limit(1);
    if (!admin) return false;
    await audit(tx, { companyId: id, actorId: null, action: 'support.enter', entity: 'companies', entityId: id, data: { superAdminUserId: userId } });
    return true;
  });
  if (!ok) redirect(`/super-admin/companies/${id}?supportError=1`);
  (await cookies()).set(SUPPORT_COOKIE, id, { ...COOKIE, maxAge: SUPPORT_HOURS * 3600 });
  redirect(to);
}

/** Leaves the company and goes back to its page in Super Admin. */
export async function leaveCompanyAction() {
  const s = await getSession();
  const jar = await cookies();
  const id = jar.get(SUPPORT_COOKIE)?.value;
  jar.set(SUPPORT_COOKIE, '', { ...COOKIE, maxAge: 0, expires: new Date(0) });
  if (s.state === 'ok' && s.ctx.support) {
    const db = await getDb();
    await withTenant(db, { companyId: s.ctx.companyId, userId: s.ctx.userId }, (tx) =>
      audit(tx, { companyId: s.ctx.companyId, actorId: null, action: 'support.leave', entity: 'companies', entityId: s.ctx.companyId, data: { superAdminUserId: s.ctx.userId } }),
    );
  }
  redirect(id && z.uuid().safeParse(id).success ? `/super-admin/companies/${id}` : '/super-admin');
}
