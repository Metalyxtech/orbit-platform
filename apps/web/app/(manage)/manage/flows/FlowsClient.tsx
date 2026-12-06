'use client';
import Link from 'next/link';
import { useState } from 'react';
import { EmptyState, Icon, type IconName } from '@orbit/ui';
import type { CompanyFlows } from '@/company-admin/company-flows';
import { FlowChain } from '../company/approvals/FlowChain';

// Home > Approval flows: who approves what in the company, in the same boxes as Company admin >
// Approval workflows, read-only. The viewer's own approvers come first.

const ICON: Record<string, IconName> = { procurement: 'cart', sales: 'trend', production: 'wrench', quality: 'badge' };
const none = () => {};

function Boxes({ steps }: { steps: string[] }) {
  return (
    <ol className="o-lk-steps o-fl-mine">
      {steps.map((s, i) => (
        <li key={i} className="o-lk-step">
          <b>{i + 1}</b>
          <span className="o-lk-label">{s}</span>
        </li>
      ))}
    </ol>
  );
}

export function FlowsClient({ flows, admin }: { flows: CompanyFlows; admin: boolean }) {
  const tabs = [
    ...(flows.linked.length ? [{ id: 'linked', label: 'Across portals', icon: 'right' as IconName }] : []),
    ...flows.portals.map((p) => ({ id: p.id, label: p.name, icon: ICON[p.id] ?? ('grid' as IconName) })),
  ];
  const [tab, setTab] = useState(tabs[0]?.id ?? '');
  const cards = tab === 'linked' ? flows.linked : (flows.portals.find((p) => p.id === tab)?.cards ?? []);
  const open = (id: string) => (tabs.some((t) => t.id === id) ? setTab(id) : none());
  return (
    <>
      <header className="o-top">
        <strong>Approval flows</strong>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>Approval flows</h1>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              Who checks and approves each kind of work in the company, step by step.{' '}
              {admin ? (
                <>
                  Change them in <Link href="/manage/company/approvals">Approval workflows</Link>.
                </>
              ) : (
                'Your company admin sets these.'
              )}
            </p>
          </div>
        </div>

        {(flows.mine.timesheet.length > 0 || flows.mine.leave) && (
          <section className="o-panel o-lk" aria-labelledby="fl-mine">
            <div className="o-lk-head">
              <h2 id="fl-mine">Your approvers</h2>
            </div>
            {flows.mine.timesheet.length > 0 && (
              <div className="o-fl-row">
                <span className="o-fl-what">
                  <Icon name="calendar" size={14} /> Your timesheet
                </span>
                <Boxes steps={flows.mine.timesheet} />
              </div>
            )}
            {flows.mine.leave && (
              <div className="o-fl-row">
                <span className="o-fl-what">
                  <Icon name="calendar" size={14} /> Your leave
                </span>
                <Boxes steps={flows.mine.leave.steps} />
                <span className="faint o-fl-note">{flows.mine.leave.detail}</span>
              </div>
            )}
          </section>
        )}

        {tabs.length === 0 ? (
          <EmptyState title="No approval flows in your portals yet." />
        ) : (
          <>
            <nav className="o-pp-tabs" role="tablist" aria-label="Portals">
              {tabs.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} className={t.id === tab ? 'on' : undefined} onClick={() => setTab(t.id)}>
                  <Icon name={t.icon} size={15} /> {t.label}
                </button>
              ))}
            </nav>
            {cards.map((l) => (
              <FlowChain key={l.id} l={l} open={open} viewOnlyLabel={flows.viewOnlyLabel} readOnly />
            ))}
          </>
        )}
      </div>
    </>
  );
}
