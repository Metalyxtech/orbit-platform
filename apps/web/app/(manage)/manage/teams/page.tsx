import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { canManageTeams, teamsOverview } from '@orbit/core/teams';
import { teamSetsOverview } from '@orbit/core/team-sets';
import { companyPortalOn } from '@orbit/core/plan-portals';
import { TRADES, tradeChoices } from '@orbit/portal-production/server';
import { EmptyState } from '@orbit/ui';
import { buildFlows } from '@/company-admin/approval-chains';
import { readPeopleAndPortals } from '@/company-admin/people';
import { TeamsClient } from './TeamsClient';
import { TeamSets, type RoleSlot } from './TeamSets';

export const dynamic = 'force-dynamic';

/** GM and company admins: put people on each project (won sales order). */
export default async function ProjectTeamsPage() {
  const s = await getSession();
  if (s.state !== 'ok' || !canManageTeams(s.ctx)) redirect('/manage');
  const d = await query((tx, ctx) => teamsOverview(tx, ctx));
  const t = await query(async (tx, ctx) => {
    const sets = await teamSetsOverview(tx, ctx);
    // Production forms a team can work to (fabrication, rebar…), when the company uses Production.
    const trades = (await companyPortalOn(tx, ctx.companyId, 'production'))
      ? (await tradeChoices(tx, ctx.companyId)).map((id) => ({ id, name: TRADES.find((x) => x.id === id)?.name ?? id }))
      : [];
    // The approving roles of each portal and who holds them, so a team missing one is flagged.
    const { roleBased } = await buildFlows(tx, ctx, await readPeopleAndPortals(tx, ctx));
    const slots: RoleSlot[] = roleBased.flatMap((p) =>
      p.roles.map((r) => ({ portal: p.name, label: r.label, holders: r.people.filter((x) => !x.admin).map((x) => x.id) })).filter((r) => r.holders.length > 0),
    );
    return { sets, trades, slots };
  });
  return (
    <>
      <header className="o-top">
        <strong>Project teams</strong>
      </header>
      <div className="o-page">
        <p className="muted" style={{ fontSize: 13, margin: 0, maxWidth: '75ch' }}>
          Put the people who work on a project in its team: its managers, engineers, supervisors, store keepers and QC. A project with a team is seen <strong>only by its team</strong>, the GM and
          company admins, in Sales, Production, Purchase and Quality, including approvals and task lists. Projects without a team stay open to everyone.
        </p>
        <p className="muted" style={{ fontSize: 12, margin: 0 }}>
          {d.fromSales
            ? 'Projects come from Sales: each won enquiry (sales order) is a project.'
            : 'Your company does not use the Sales portal, so add your projects here. They also appear in Timesheet (hours) and Purchase (requests), and work orders can be made for them.'}
        </p>
        {!d.ready ? (
          <EmptyState title="Project teams switch on after the latest database update." />
        ) : (
          <>
            {t.sets.ready && <TeamSets sets={t.sets.sets} suggestions={t.sets.suggestions} people={d.people} trades={t.trades} slots={t.slots} />}
            <TeamsClient
              projects={d.projects}
              people={d.people}
              canAdd={!d.fromSales}
              sets={t.sets.ready ? t.sets.sets : null}
              links={t.sets.links}
              trades={t.trades}
            />
          </>
        )}
      </div>
    </>
  );
}
