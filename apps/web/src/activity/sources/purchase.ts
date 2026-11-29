import { desc, eq } from 'drizzle-orm';
import { procEvents, procQuoteFiles, procReceiptFiles, procRequests } from '@orbit/db';
import { kindOf, safely, type ActivityKind, type Source } from '../types';
import { scopeWhere } from './where';

// Purchase: the request timeline (approvals and rejections are recorded as such), and the supplier
// quotation and delivery files.

const href = (id: string) => `/procurement/request?id=${id}`;
const KIND: Record<string, ActivityKind> = {
  approval: 'approval',
  rejection: 'rejection',
  inspection: 'step',
};

export const purchaseEventsSource: Source = (tx, s) =>
  safely(tx, async (sp) => {
    const where = scopeWhere(
      s,
      {
        company: procEvents.companyId,
        at: procEvents.createdAt,
        by: procEvents.byId,
        record: procEvents.requestId,
      },
      s.ids?.request,
    );
    if (!where) return [];
    const rows = await sp
      .select({
        e: procEvents,
        ref: procRequests.number,
        po: procRequests.poNo,
      })
      .from(procEvents)
      .innerJoin(procRequests, eq(procRequests.id, procEvents.requestId))
      .where(where)
      .orderBy(desc(procEvents.createdAt))
      .limit(s.limit);
    return rows.map(({ e, ref, po }) => ({
      id: `pe-${e.id}`,
      at: e.createdAt,
      area: 'Purchase',
      kind: KIND[e.kind] ?? kindOf(e.text),
      text: e.note ? `${e.text}. Note: ${e.note}` : e.text,
      ref: po ? `${ref} / ${po}` : ref,
      href: href(e.requestId),
      byId: e.byId,
    }));
  });

export const purchaseFilesSource: Source = async (tx, s) => {
  const quotes = await safely(tx, async (sp) => {
    const where = scopeWhere(
      s,
      {
        company: procQuoteFiles.companyId,
        at: procQuoteFiles.createdAt,
        by: procQuoteFiles.byId,
        record: procQuoteFiles.requestId,
      },
      s.ids?.request,
    );
    if (!where) return [];
    const rows = await sp
      .select({ f: procQuoteFiles, ref: procRequests.number })
      .from(procQuoteFiles)
      .innerJoin(procRequests, eq(procRequests.id, procQuoteFiles.requestId))
      .where(where)
      .orderBy(desc(procQuoteFiles.createdAt))
      .limit(s.limit);
    return rows
      .filter(({ f }) => f.uploaded)
      .map(({ f, ref }) => ({
        id: `pq-${f.id}`,
        at: f.createdAt,
        area: 'Purchase',
        kind: 'file' as const,
        text: 'Supplier quotation uploaded',
        ref,
        href: href(f.requestId),
        byId: f.byId,
        file: f.fileName,
      }));
  });
  const receipts = await safely(tx, async (sp) => {
    const where = scopeWhere(
      s,
      {
        company: procReceiptFiles.companyId,
        at: procReceiptFiles.createdAt,
        by: procReceiptFiles.byId,
        record: procReceiptFiles.requestId,
      },
      s.ids?.request,
    );
    if (!where) return [];
    const rows = await sp
      .select({ f: procReceiptFiles, ref: procRequests.number })
      .from(procReceiptFiles)
      .innerJoin(procRequests, eq(procRequests.id, procReceiptFiles.requestId))
      .where(where)
      .orderBy(desc(procReceiptFiles.createdAt))
      .limit(s.limit);
    return rows
      .filter(({ f }) => f.uploaded)
      .map(({ f, ref }) => ({
        id: `pr-${f.id}`,
        at: f.createdAt,
        area: 'Purchase',
        kind: 'file' as const,
        text: 'Delivery document uploaded (MTC, delivery note)',
        ref,
        href: href(f.requestId),
        byId: f.byId,
        file: f.fileName,
      }));
  });
  return [...quotes, ...receipts];
};
