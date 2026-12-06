'use client';
import { Fragment } from 'react';
import { Icon } from '@orbit/ui';
import type { ApprovalSetup } from '@/company-admin/approval-chains';

// Across portals: work handed from one portal to the next carries on into that portal's approvals
// (a material request approved in Production goes through Purchase's approvals, then Quality).
// Read-only here: people are changed on each portal's tab, steps in each portal's settings.

type Linked = ApprovalSetup['linked'][number];

function Names({ names }: { names: string[] }) {
  if (!names.length) return <span className="o-lk-none">Nobody yet</span>;
  return (
    <span className="o-lk-names">
      {names.slice(0, 3).join(', ')}
      {names.length > 3 ? ` +${names.length - 3}` : ''}
    </span>
  );
}

function Chain({ l, open }: { l: Linked; open: (portal: string) => void }) {
  let n = 0;
  return (
    <section className="o-panel o-lk">
      <h2>{l.name}</h2>
      <ol className="o-lk-flow">
        <li className="o-lk-end">
          <Icon name="dot" size={12} /> {l.start}
        </li>
        {l.parts.map((part) => (
          <li key={part.portal + part.flow} className="o-lk-part">
            <div className="o-lk-portal">
              <strong>{part.portalName}</strong>
              <span className="faint">{part.flow}</span>
            </div>
            {part.off ? (
              <p className="faint o-lk-off">Skipped: {part.off}</p>
            ) : (
              <ul className="o-lk-steps">
                {part.steps.map((s, i) => (
                  <Fragment key={i}>
                    <li className="o-lk-step">
                      <b>{++n}</b>
                      <span>
                        <span className="o-lk-label">{s.label}</span>
                        <Names names={s.names} />
                      </span>
                      {s.roleTab && (
                        <button type="button" className="o-lk-change" onClick={() => open(s.roleTab!)}>
                          Change
                        </button>
                      )}
                    </li>
                  </Fragment>
                ))}
              </ul>
            )}
          </li>
        ))}
        <li className="o-lk-end done">
          <Icon name="check" size={12} /> {l.end}
        </li>
      </ol>
    </section>
  );
}

export function LinkedTab({ setup, open }: { setup: ApprovalSetup; open: (portal: string) => void }) {
  return (
    <div className="o-rt">
      <p className="muted" style={{ margin: 0 }}>
        When work moves from one portal to the next, it carries on into that portal’s approvals. For example a material request approved in Production then goes through Purchase approvals. Change
        people on each portal’s tab.
      </p>
      {setup.linked.map((l) => (
        <Chain key={l.id} l={l} open={open} />
      ))}
    </div>
  );
}
