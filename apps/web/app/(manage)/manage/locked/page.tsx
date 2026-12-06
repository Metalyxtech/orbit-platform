import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { companyPortalsByPlan } from '@orbit/core/plan-portals';
import { Icon } from '@orbit/ui';
import { portalModules } from '@/portals';

export const dynamic = 'force-dynamic';

const nameOf = (p: string) => portalModules[p]?.manifest.name ?? p;

/** Opened when someone follows a link to a portal the company's paid plan does not include. */
export default async function LockedPortalPage({ searchParams }: { searchParams: Promise<{ portal?: string }> }) {
  const s = await getSession();
  if (s.state !== 'ok') redirect('/');
  const { portal = '' } = await searchParams;
  const byPlan = await query((tx, ctx) => companyPortalsByPlan(tx, ctx.companyId));
  // Not locked (any more): straight back to it.
  if (portalModules[portal] && byPlan.open.includes(portal)) redirect(`/${portal}`);
  const admin = s.ctx.role === 'company_admin';
  const name = nameOf(portal);
  const included = (byPlan.plan ?? []).filter((p) => portalModules[p]).map(nameOf);
  return (
    <>
      <header className="o-top">
        <strong>{name}</strong>
      </header>
      <div className="o-page">
        <section className="o-panel o-planlock-page">
          <span className="o-planlock-ico" aria-hidden>
            <Icon name="lock" size={24} />
          </span>
          <h1>{name} needs a subscription</h1>
          <p>
            {included.length ? (
              <>
                Your company&apos;s plan includes <strong>{included.join(', ')}</strong>.{' '}
              </>
            ) : null}
            {name} is not part of it, so its pages, its settings and the options that link it to your other portals are closed.
          </p>
          <p className="muted">
            {admin
              ? `Choose a plan with ${name} in Plan and billing: it opens at once after payment. Nothing entered in ${name} is lost.`
              : `Ask your company admin to add ${name} to the company's plan.`}
          </p>
          <div className="o-planlock-actions">
            {admin && (
              <Link className="o-btn primary" href="/manage/company/billing">
                See plans
              </Link>
            )}
            <Link className="o-btn" href="/manage/home">
              Back to my dashboard
            </Link>
          </div>
        </section>
      </div>
    </>
  );
}
