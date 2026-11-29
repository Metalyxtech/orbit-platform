import { and, desc, eq, gte, lt, notLike, type SQL } from 'drizzle-orm';
import { auditLog } from '@orbit/db';
import { actionLabel } from '../../history';
import { kindOf, safely, type Source } from '../types';

// The company's change log: settings, people and access, accounts, languages, billing... Actions
// that the portals already show in their own timelines are skipped here so nothing appears twice.

const SHOWN_ELSEWHERE = [
  'sales.enquiry.%',
  'sales.quote.%',
  'sales.order.%',
  'sales.invoice.%',
  'sales.payment%',
  'production.wo.%',
  'production.mr.%',
  'production.qc.%',
  'production.ncr.%',
  'production.drawing.%',
  'production.store.%',
  'procurement.request.%',
  'quality.%',
  'hr.leave%',
];

export const auditSource: Source = (tx, s) =>
  safely(tx, async (sp) => {
    if (s.ids) return [];
    const parts: SQL[] = [eq(auditLog.companyId, s.companyId), ...SHOWN_ELSEWHERE.map((p) => notLike(auditLog.action, p))];
    if (s.actor) parts.push(eq(auditLog.actorId, s.actor));
    if (s.before) parts.push(lt(auditLog.at, s.before));
    if (s.since) parts.push(gte(auditLog.at, s.since));
    const rows = await sp
      .select()
      .from(auditLog)
      .where(and(...parts))
      .orderBy(desc(auditLog.at))
      .limit(s.limit);
    return rows.map((r) => {
      const { area, label, details } = actionLabel(r.action, r.data);
      const text = details.length ? `${label}: ${details.join('; ')}` : label;
      return {
        id: `au-${r.id}`,
        at: r.at,
        area,
        kind: kindOf(label),
        text,
        ref: null,
        href: null,
        byId: r.actorId,
      };
    });
  });
