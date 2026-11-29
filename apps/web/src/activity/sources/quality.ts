import { desc, eq } from 'drizzle-orm';
import { qcEvents, qcInspections } from '@orbit/db';
import { kindOf, safely, type Source } from '../types';
import { scopeWhere } from './where';

// Quality: every inspection's timeline (results, NCRs, QC manager approvals).

export const qualityEventsSource: Source = (tx, s) =>
  safely(tx, async (sp) => {
    const where = scopeWhere(
      s,
      {
        company: qcEvents.companyId,
        at: qcEvents.createdAt,
        by: qcEvents.byId,
        record: qcEvents.inspectionId,
      },
      s.ids?.inspection,
    );
    if (!where) return [];
    const rows = await sp
      .select({
        e: qcEvents,
        ref: qcInspections.number,
        src: qcInspections.sourceRef,
      })
      .from(qcEvents)
      .innerJoin(qcInspections, eq(qcInspections.id, qcEvents.inspectionId))
      .where(where)
      .orderBy(desc(qcEvents.createdAt))
      .limit(s.limit);
    return rows.map(({ e, ref, src }) => ({
      id: `qc-${e.id}`,
      at: e.createdAt,
      area: 'Quality',
      kind: kindOf(e.text),
      text: e.text,
      ref: `${ref} (${src})`,
      href: `/quality/inspection?id=${e.inspectionId}`,
      byId: e.byId,
    }));
  });
