import { and, desc, eq, gte, isNotNull, like, lt, type SQL } from 'drizzle-orm';
import { memberships, timesheets, users, workflowInstances, workflowTasks } from '@orbit/db';
import { safely, type Source } from '../types';

// Timesheet: weeks submitted, and approval decisions on them (approved, returned). Not shown on
// project pages: a project page shows the hours instead.

const week = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
const VERB: Record<string, string> = {
  approved: 'approved',
  returned: 'returned',
  rejected: 'rejected',
  cancelled: 'cancelled',
};

export const timesheetSubmitSource: Source = (tx, s) =>
  safely(tx, async (sp) => {
    if (s.ids) return [];
    const parts: SQL[] = [eq(timesheets.companyId, s.companyId), isNotNull(timesheets.submittedAt)];
    if (s.actor) parts.push(eq(timesheets.membershipId, s.actor));
    if (s.before) parts.push(lt(timesheets.submittedAt, s.before));
    if (s.since) parts.push(gte(timesheets.submittedAt, s.since));
    const rows = await sp
      .select({ t: timesheets })
      .from(timesheets)
      .where(and(...parts))
      .orderBy(desc(timesheets.submittedAt))
      .limit(s.limit);
    return rows.map(({ t }) => ({
      id: `ts-${t.id}-${t.revision}`,
      at: t.submittedAt!,
      area: 'Timesheet',
      kind: 'submit' as const,
      text: `Timesheet for the week of ${week(t.weekStart)} submitted: ${t.totalHours} h, ${t.overtimeHours} h overtime${t.revision ? ` (revision ${t.revision})` : ''}`,
      ref: null,
      href: null,
      byId: t.membershipId,
    }));
  });

export const timesheetDecisionSource: Source = (tx, s) =>
  safely(tx, async (sp) => {
    if (s.ids) return [];
    const parts: SQL[] = [eq(workflowTasks.companyId, s.companyId), isNotNull(workflowTasks.decidedAt), like(workflowInstances.kind, 'timesheet%')];
    if (s.actor) parts.push(eq(workflowTasks.decidedBy, s.actor));
    if (s.before) parts.push(lt(workflowTasks.decidedAt, s.before));
    if (s.since) parts.push(gte(workflowTasks.decidedAt, s.since));
    const rows = await sp
      .select({
        k: workflowTasks,
        week: timesheets.weekStart,
        owner: users.name,
      })
      .from(workflowTasks)
      .innerJoin(workflowInstances, eq(workflowInstances.id, workflowTasks.instanceId))
      .innerJoin(timesheets, eq(timesheets.id, workflowInstances.subjectId))
      .innerJoin(memberships, eq(memberships.id, timesheets.membershipId))
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(...parts))
      .orderBy(desc(workflowTasks.decidedAt))
      .limit(s.limit);
    return rows
      .filter(({ k }) => VERB[k.status])
      .map(({ k, week: w, owner }) => ({
        id: `tk-${k.id}`,
        at: k.decidedAt!,
        area: 'Timesheet',
        kind: k.status === 'approved' ? ('approval' as const) : ('rejection' as const),
        text: `${owner}'s timesheet for the week of ${week(w)} ${VERB[k.status]} (${k.stepName})${k.comment ? `: ${k.comment}` : ''}`,
        ref: null,
        href: null,
        byId: k.decidedBy,
      }));
  });
