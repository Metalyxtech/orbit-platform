'use client';
import Link from 'next/link';
import { useState } from 'react';
import { EmptyState, Icon, type IconName } from '@orbit/ui';
import type { ApprovalSetup } from '@/company-admin/approval-chains';
import { ChainsTab } from './ChainsTab';
import { CompanySize, type SizeProps } from './CompanySize';
import { LinkedTab } from './LinkedTab';
import { RoleTab } from './RoleTab';

// Company admin > Approval workflows: who approves whom, simply.
//   Timesheet and leave: each person and their approvers, in order.
//   Other portals: who holds the approving roles there.

const ICON: Record<string, IconName> = { procurement: 'cart', sales: 'trend', production: 'wrench', quality: 'badge' };

export function ApprovalsClient({ setup, size }: { setup: ApprovalSetup; size: SizeProps }) {
  const tabs = [
    ...(setup.timesheet ? [{ id: 'people', label: 'Timesheet and leave', icon: 'calendar' as IconName }] : []),
    ...(setup.timesheet && setup.people.some((p) => p.crew) ? [{ id: 'crew', label: 'Crew', icon: 'team' as IconName }] : []),
    ...(setup.linked.length ? [{ id: 'linked', label: 'Across portals', icon: 'right' as IconName }] : []),
    ...setup.roleBased.map((p) => ({ id: p.id, label: p.name, icon: ICON[p.id] ?? ('grid' as IconName) })),
  ];
  const [tab, setTab] = useState(tabs[0]?.id ?? '');
  const portal = setup.roleBased.find((p) => p.id === tab);
  // "Change" on a box: that portal's tab, scrolled to who holds each role (also when already on it).
  const open = (id: string) => {
    setTab(id);
    setTimeout(() => document.getElementById('o-rt-roles')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  return (
    <>
      <header className="o-top">
        <strong>Approval workflows</strong>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>Approval workflows</h1>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              Who approves whom. Choose a tab, then set the approvers. Changes apply to new requests.
            </p>
          </div>
          <Link className="o-btn" href="/manage/company/people">
            People and portals
          </Link>
        </div>
        {tabs.length === 0 ? (
          <EmptyState title="No portals with approvals yet." />
        ) : (
          <>
            {setup.roleBased.length > 0 && <CompanySize {...size} />}
            <nav className="o-pp-tabs" role="tablist" aria-label="Portals">
              {tabs.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} className={t.id === tab ? 'on' : undefined} onClick={() => setTab(t.id)}>
                  <Icon name={t.icon} size={15} /> {t.label}
                </button>
              ))}
            </nav>
            {tab === 'people' && <ChainsTab key="people" setup={setup} />}
            {tab === 'crew' && <ChainsTab key="crew" setup={setup} crew />}
            {tab === 'linked' && <LinkedTab setup={setup} open={open} />}
            {portal && <RoleTab key={portal.id} portal={portal} flows={setup.portalFlows[portal.id] ?? []} open={open} viewOnlyLabel={setup.viewOnlyLabel} />}
            {/* The flow sets the roles in order; teams put people in them for each project. */}
            <div className="o-panel o-row" style={{ justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', borderLeft: '3px solid var(--steel)' }}>
              <span>
                <strong>Next: teams.</strong> <span className="muted">Save the teams you work as (supervisors, crews, engineers, manager) and give each project its team in one click.</span>
              </span>
              <Link className="o-btn primary" href="/manage/teams">
                <Icon name="team" size={14} /> Set up teams
              </Link>
            </div>
          </>
        )}
      </div>
    </>
  );
}
