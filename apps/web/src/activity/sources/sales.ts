import { desc, eq } from 'drizzle-orm';
import { salesDocs, salesEnquiries, salesEvents } from '@orbit/db';
import { kindOf, safely, type Source } from '../types';
import { scopeWhere } from './where';

// Sales: everything on an enquiry's timeline, and the project documents uploaded to it.

const href = (id: string) => `/sales/enquiry?id=${id}`;

export const salesEventsSource: Source = (tx, s) =>
  safely(tx, async (sp) => {
    const where = scopeWhere(
      s,
      {
        company: salesEvents.companyId,
        at: salesEvents.createdAt,
        by: salesEvents.byId,
        record: salesEvents.enquiryId,
      },
      s.ids?.enquiry,
    );
    if (!where) return [];
    const rows = await sp
      .select({ e: salesEvents, ref: salesEnquiries.number })
      .from(salesEvents)
      .innerJoin(salesEnquiries, eq(salesEnquiries.id, salesEvents.enquiryId))
      .where(where)
      .orderBy(desc(salesEvents.createdAt))
      .limit(s.limit);
    return rows.map(({ e, ref }) => ({
      id: `se-${e.id}`,
      at: e.createdAt,
      area: 'Sales',
      kind: kindOf(e.text),
      text: e.text,
      ref,
      href: href(e.enquiryId),
      byId: e.byId,
    }));
  });

export const salesFilesSource: Source = (tx, s) =>
  safely(tx, async (sp) => {
    const where = scopeWhere(
      s,
      {
        company: salesDocs.companyId,
        at: salesDocs.createdAt,
        by: salesDocs.byId,
        record: salesDocs.enquiryId,
      },
      s.ids?.enquiry,
    );
    if (!where) return [];
    const rows = await sp
      .select({ d: salesDocs, ref: salesEnquiries.number })
      .from(salesDocs)
      .innerJoin(salesEnquiries, eq(salesEnquiries.id, salesDocs.enquiryId))
      .where(where)
      .orderBy(desc(salesDocs.createdAt))
      .limit(s.limit);
    return rows
      .filter(({ d }) => d.kind === 'link' || d.uploaded)
      .map(({ d, ref }) => ({
        id: `sd-${d.id}`,
        at: d.createdAt,
        area: 'Sales',
        kind: 'file' as const,
        text:
          d.kind === 'link'
            ? `Link added to ${d.section === 'costing' ? 'costing' : 'project'} documents`
            : `Uploaded to ${d.section === 'costing' ? 'costing' : 'project'} documents`,
        ref,
        href: href(d.enquiryId),
        byId: d.byId,
        file: d.name,
      }));
  });
