import { eq } from 'drizzle-orm';
import type { SessionContext } from '@orbit/core';
import { memberships, type Tx } from '@orbit/db';
import { route as hrRoute } from '@orbit/portal-hr/server';
import { LEAVE_ROUTES } from '@orbit/portal-hr/config';
import { personChains } from '@orbit/portal-timesheet/server';
import { buildFlows } from './approval-chains';
import { readPeopleAndPortals } from './people';

// Home > Approval flows: the approval flows the company admin set, shown read-only to everyone in
// the company in the same layout as Approval workflows, plus who approves the viewer's own
// timesheet and leave. Changes are made only in Company admin > Approval workflows.

export async function companyFlows(tx: Tx, ctx: SessionContext) {
  const data = await readPeopleAndPortals(tx, ctx);
  const { linked, portalFlows, viewOnlyLabel } = await buildFlows(tx, ctx, data);
  // Read-only: no box editors, no "Change" links to admin tabs.
  const plain = <T extends { parts: { edit: unknown; steps: { roleTab: string | null }[] }[] }>(l: T): T => ({
    ...l,
    parts: l.parts.map((p) => ({ ...p, edit: null, steps: p.steps.map((s) => ({ ...s, roleTab: null })) })),
  });
  const names = new Map(data.people.map((p) => [p.membershipId, p.name]));
  const portalNames = new Map(data.portals.map((p) => [p.id, p.name]));

  // The viewer's own timesheet approvers, in order.
  let mine: string[] = [];
  if (data.portals.some((p) => p.id === 'timesheet')) {
    const [me] = await tx.select({ sup: memberships.supervisorId }).from(memberships).where(eq(memberships.id, ctx.membershipId));
    const chain = await tx
      .transaction((sp) => personChains(sp, ctx.companyId, [{ id: ctx.membershipId, supervisorId: me?.sup ?? null }]))
      .then((r) => r.chains[ctx.membershipId] ?? [])
      .catch(() => [] as string[]);
    mine = chain.map((t) =>
      t === 'sup'
        ? 'Your supervisor'
        : t === 'pm'
          ? 'Project manager of the job'
          : t.startsWith('role:')
            ? `Any ${(data.roleNames[t.slice(5)] ?? t.slice(5)).toLowerCase()}`
            : (names.get(t.slice(7)) ?? 'Someone who has left'),
    );
  }
  // Who decides leave (HR settings).
  const leaveId = data.portals.some((p) => p.id === 'hr') ? await hrRoute.leaveRoute(tx, ctx.companyId) : null;
  const leaveRoute = leaveId ? (LEAVE_ROUTES.find((r) => r.id === leaveId) ?? null) : null;

  return {
    viewOnlyLabel,
    mine: { timesheet: mine, leave: leaveRoute ? { name: leaveRoute.name, steps: leaveRoute.steps, detail: leaveRoute.detail } : null },
    linked: linked.map(plain),
    portals: Object.entries(portalFlows).map(([id, cards]) => ({ id, name: portalNames.get(id) ?? id, cards: cards.map(plain) })),
  };
}
export type CompanyFlows = Awaited<ReturnType<typeof companyFlows>>;
