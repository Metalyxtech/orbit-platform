'use client';
import type { ApprovalSetup } from '@/company-admin/approval-chains';
import { FlowChain } from './FlowChain';

// Across portals: work handed from one portal to the next carries on into that portal's approvals
// (a material request approved in Production goes through Purchase's approvals, then Quality).

export function LinkedTab({ setup, open }: { setup: ApprovalSetup; open: (portal: string) => void }) {
  return (
    <div className="o-rt">
      <p className="muted" style={{ margin: 0 }}>
        When work moves from one portal to the next, it carries on into that portal’s approvals. Press Set flow to choose who approves, box by box. Each box is a role; the people in that role approve.
      </p>
      {setup.linked.map((l) => (
        <FlowChain key={l.id} l={l} open={open} viewOnlyLabel={setup.viewOnlyLabel} />
      ))}
    </div>
  );
}
