import { redirect } from 'next/navigation';
import { companyIndustry, readMemberPortals } from '@orbit/core';
import { cookies } from 'next/headers';
import { COMPANY_COOKIE, getSession, query } from '@orbit/core/next';
import { accessiblePortals } from '@/portal-access';
import { crmChoice, KIND_COOKIE } from '@/crm/entry';
import { requireAgreement } from '@/legal/gate';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const s = await getSession();
  if (s.state === 'signed_out') {
    // First visit: choose Manufacturing, Production or CRM. The choice is remembered in this browser.
    const kind = (await cookies()).get(KIND_COOKIE)?.value;
    redirect(kind === 'crm' ? '/crm/start?mode=signin' : kind ? '/sign-in' : '/start');
  }
  if (s.state === 'pending') redirect('/pending');
  // In several companies and none chosen yet in this sign-in: ask which one to open.
  if (s.state === 'ok' && s.companies.length > 1) {
    const chosen = (await cookies()).get(COMPANY_COOKIE)?.value;
    if (!s.companies.some((c) => c.id === chosen)) redirect('/choose-company');
  }
  await requireAgreement(s);
  if (s.state === 'no_company') redirect(s.isSuperAdmin ? '/super-admin' : (await crmChoice()) ? '/crm/register' : '/register');
  // Management (GM / CEO) start in the Management workspace, above every portal.
  if (s.state === 'ok' && s.ctx.role === 'management') redirect('/manage');
  const { open, waiting, industry } = await query(async (tx, ctx) => ({
    industry: await companyIndustry(tx, ctx.companyId),
    open: await accessiblePortals(tx, ctx),
    waiting: (await readMemberPortals(tx, [ctx.membershipId])).some((r) => r.status === 'requested'),
  }));
  // A property company works in the CRM: open it straight away.
  if (industry === 'realestate' && open.includes('estatedesk')) redirect('/estatedesk');
  // Everyone with a portal starts on a dashboard of cards: company admins on the company Overview,
  // everyone else on My dashboard (a card per portal, a small card per thing they can do).
  if (open.length && s.state === 'ok') redirect(s.ctx.role === 'company_admin' ? '/manage' : '/manage/home');
  // A company admin with no portal yet (e.g. waiting for a custom portal) works in Company admin.
  if (!open.length && !waiting && s.state === 'ok' && s.ctx.role === 'company_admin') redirect('/manage/company/custom');
  redirect(open.length || waiting ? '/portals' : '/pending?reason=portals');
}
