import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { isManager, workspaceFor } from '@/management/workspaces';
import { accessiblePortals, lockedPortals } from '@/portal-access';
import { portalModules } from '@/portals';
import { PortalActivity } from '@/management/PortalActivity';
import { PortalTabs } from '../../PortalTabs';

const ACTIVITY = 'activity';

export const dynamic = 'force-dynamic';

/**
 * One portal inside the Management workspace: /manage/<portal>/<tab>. The tabs come from the
 * portal's management module (src/management/modules.ts), so this page never changes per portal.
 */
export default async function ManagePortal({
  params,
  searchParams,
}: {
  params: Promise<{ portal: string; tab?: string[] }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const [{ portal, tab }, sp] = await Promise.all([params, searchParams]);
  const s = await getSession();
  if (s.state !== 'ok') redirect('/');
  if (!isManager(s.ctx)) redirect('/manage/messages');
  const mod = workspaceFor(s.ctx).modules[portal];
  const portalMod = portalModules[portal];
  if (!portalMod) notFound();
  const { open, locked } = await query(async (tx, ctx) => ({ open: await accessiblePortals(tx, ctx), locked: await lockedPortals(tx, ctx.companyId) }));
  if (!open.includes(portal)) redirect(locked.includes(portal) ? `/manage/locked?portal=${portal}` : '/manage');

  // Every portal has "Approvals and activity" (what waits for you there and what happened lately),
  // then the charts of its management module, when it has one.
  const tabs = [{ id: ACTIVITY, label: 'Approvals and activity' }, ...(mod?.tabs ?? []).map((t) => ({ id: t.id, label: t.label }))];
  const id = tab?.[0];
  const current = mod?.tabs.find((t) => t.id === id);
  if (id !== ACTIVITY && !current) redirect(`/manage/${portal}/${mod?.tabs[0]?.id ?? ACTIVITY}`);
  const View = current?.View;
  return (
    <>
      <header className="o-top">
        <strong>{portalMod.manifest.name}</strong>
      </header>
      <div className="o-page">
        <div className="o-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <PortalTabs base={`/manage/${portal}`} tabs={tabs} current={current?.id ?? ACTIVITY} />
          {current && mod?.links?.length ? (
            <div className="o-row" style={{ gap: 6 }}>
              {mod.links.map((l) => (
                <Link key={l.path} className="o-btn small" href={`/${portal}/${l.path}`}>
                  {l.label}
                </Link>
              ))}
            </div>
          ) : null}
        </div>
        {View ? <View params={sp} /> : <PortalActivity portal={portal} />}
      </div>
    </>
  );
}
