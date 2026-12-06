'use client';
import Link from 'next/link';
import { useState } from 'react';
import { EmptyState, Icon, type IconName } from '@orbit/ui';
import type { ApprovalSetup } from '@/company-admin/approval-chains';
import { ChainsTab } from './ChainsTab';
import { RoleTab } from './RoleTab';

// Company admin > Approval workflows: who approves whom, simply.
//   Timesheet and leave: each person and their approvers, in order.
//   Other portals: who holds the approving roles there.

const ICON: Record<string, IconName> = { procurement: 'cart', sales: 'trend', production: 'wrench', quality: 'badge' };

export function ApprovalsClient({ setup }: { setup: ApprovalSetup }) {
  const tabs = [
    ...(setup.timesheet ? [{ id: 'people', label: 'Timesheet and leave', icon: 'calendar' as IconName }] : []),
    ...setup.roleBased.map((p) => ({ id: p.id, label: p.name, icon: ICON[p.id] ?? ('grid' as IconName) })),
  ];
  const [tab, setTab] = useState(tabs[0]?.id ?? '');
  const portal = setup.roleBased.find((p) => p.id === tab);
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
            <nav className="o-pp-tabs" role="tablist" aria-label="Portals">
              {tabs.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} className={t.id === tab ? 'on' : undefined} onClick={() => setTab(t.id)}>
                  <Icon name={t.icon} size={15} /> {t.label}
                </button>
              ))}
            </nav>
            {tab === 'people' && <ChainsTab setup={setup} />}
            {portal && <RoleTab key={portal.id} portal={portal} />}
          </>
        )}
      </div>
    </>
  );
}
