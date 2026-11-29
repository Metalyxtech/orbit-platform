import { and, desc, eq, gte, isNotNull, lt, type SQL } from 'drizzle-orm';
import { hrLeaveRequests, hrLeaveTypes, memberships, users } from '@orbit/db';
import { safely, type Source } from '../types';

// HR: leave asked for, and leave approved or rejected. Not shown on project pages.

const day = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
const span = (a: string, b: string) => (a === b ? day(a) : `${day(a)} to ${day(b)}`);

export const leaveAskedSource: Source = (tx, s) =>
  safely(tx, async (sp) => {
    if (s.ids) return [];
    const parts: SQL[] = [eq(hrLeaveRequests.companyId, s.companyId)];
    if (s.actor) parts.push(eq(hrLeaveRequests.membershipId, s.actor));
    if (s.before) parts.push(lt(hrLeaveRequests.createdAt, s.before));
    if (s.since) parts.push(gte(hrLeaveRequests.createdAt, s.since));
    const rows = await sp
      .select({ r: hrLeaveRequests, type: hrLeaveTypes.name })
      .from(hrLeaveRequests)
      .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequests.leaveTypeId))
      .where(and(...parts))
      .orderBy(desc(hrLeaveRequests.createdAt))
      .limit(s.limit);
    return rows.map(({ r, type }) => ({
      id: `la-${r.id}`,
      at: r.createdAt,
      area: 'HR',
      kind: 'submit' as const,
      text: `Asked for ${type.toLowerCase()}, ${span(r.fromDate, r.toDate)} (${r.days} days): ${r.reason}`,
      ref: null,
      href: '/hr/leave',
      byId: r.membershipId,
    }));
  });

export const leaveDecidedSource: Source = (tx, s) =>
  safely(tx, async (sp) => {
    if (s.ids) return [];
    const parts: SQL[] = [eq(hrLeaveRequests.companyId, s.companyId), isNotNull(hrLeaveRequests.decidedAt)];
    if (s.actor) parts.push(eq(hrLeaveRequests.decidedBy, s.actor));
    if (s.before) parts.push(lt(hrLeaveRequests.decidedAt, s.before));
    if (s.since) parts.push(gte(hrLeaveRequests.decidedAt, s.since));
    const rows = await sp
      .select({ r: hrLeaveRequests, type: hrLeaveTypes.name, who: users.name })
      .from(hrLeaveRequests)
      .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequests.leaveTypeId))
      .innerJoin(memberships, eq(memberships.id, hrLeaveRequests.membershipId))
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(...parts))
      .orderBy(desc(hrLeaveRequests.decidedAt))
      .limit(s.limit);
    return rows
      .filter(({ r }) => r.status === 'approved' || r.status === 'rejected')
      .map(({ r, type, who }) => ({
        id: `ld-${r.id}`,
        at: r.decidedAt!,
        area: 'HR',
        kind: r.status === 'approved' ? ('approval' as const) : ('rejection' as const),
        text: `${who}'s ${type.toLowerCase()} ${span(r.fromDate, r.toDate)} ${r.status}${r.decisionNote ? `: ${r.decisionNote}` : ''}`,
        ref: null,
        href: '/hr/leave',
        byId: r.decidedBy,
      }));
  });
