import { desc, eq } from 'drizzle-orm';
import { prodDocs, prodEvents, prodMatRequests, prodReceiptFiles, prodReceipts, prodWorkOrders } from '@orbit/db';
import { kindOf, safely, type Source } from '../types';
import { scopeWhere } from './where';

// Production: the work-order timeline, drawings and documents, and files on deliveries received
// at the production store.

const href = (id: string) => `/production/order?id=${id}`;

export const productionEventsSource: Source = (tx, s) =>
  safely(tx, async (sp) => {
    const where = scopeWhere(
      s,
      {
        company: prodEvents.companyId,
        at: prodEvents.createdAt,
        by: prodEvents.byId,
        record: prodEvents.workOrderId,
      },
      s.ids?.workOrder,
    );
    if (!where) return [];
    const rows = await sp
      .select({ e: prodEvents, ref: prodWorkOrders.number })
      .from(prodEvents)
      .innerJoin(prodWorkOrders, eq(prodWorkOrders.id, prodEvents.workOrderId))
      .where(where)
      .orderBy(desc(prodEvents.createdAt))
      .limit(s.limit);
    return rows.map(({ e, ref }) => ({
      id: `wo-${e.id}`,
      at: e.createdAt,
      area: 'Production',
      kind: kindOf(e.text),
      text: e.text,
      ref,
      href: href(e.workOrderId),
      byId: e.byId,
    }));
  });

export const productionFilesSource: Source = async (tx, s) => {
  const docs = await safely(tx, async (sp) => {
    const where = scopeWhere(
      s,
      {
        company: prodDocs.companyId,
        at: prodDocs.createdAt,
        by: prodDocs.byId,
        record: prodDocs.workOrderId,
      },
      s.ids?.workOrder,
    );
    if (!where) return [];
    const rows = await sp
      .select({ d: prodDocs, ref: prodWorkOrders.number })
      .from(prodDocs)
      .innerJoin(prodWorkOrders, eq(prodWorkOrders.id, prodDocs.workOrderId))
      .where(where)
      .orderBy(desc(prodDocs.createdAt))
      .limit(s.limit);
    return rows
      .filter(({ d }) => d.kind === 'link' || d.uploaded)
      .map(({ d, ref }) => ({
        id: `wd-${d.id}`,
        at: d.createdAt,
        area: 'Production',
        kind: 'file' as const,
        text: d.kind === 'link' ? 'Drawing link added' : 'Drawing or document uploaded',
        ref,
        href: href(d.workOrderId),
        byId: d.byId,
        file: d.name,
      }));
  });
  const receipts = await safely(tx, async (sp) => {
    const where = scopeWhere(
      s,
      {
        company: prodReceiptFiles.companyId,
        at: prodReceiptFiles.createdAt,
        by: prodReceiptFiles.byId,
        record: prodReceiptFiles.receiptId,
      },
      s.ids?.receipt,
    );
    if (!where) return [];
    const rows = await sp
      .select({
        f: prodReceiptFiles,
        ref: prodReceipts.number,
        wo: prodMatRequests.workOrderId,
      })
      .from(prodReceiptFiles)
      .innerJoin(prodReceipts, eq(prodReceipts.id, prodReceiptFiles.receiptId))
      .leftJoin(prodMatRequests, eq(prodMatRequests.id, prodReceipts.mrId))
      .where(where)
      .orderBy(desc(prodReceiptFiles.createdAt))
      .limit(s.limit);
    return rows
      .filter(({ f }) => f.uploaded)
      .map(({ f, ref, wo }) => ({
        id: `wr-${f.id}`,
        at: f.createdAt,
        area: 'Production',
        kind: 'file' as const,
        text: 'Material receipt document uploaded',
        ref,
        href: wo ? href(wo) : null,
        byId: f.byId,
        file: f.fileName,
      }));
  });
  return [...docs, ...receipts];
};
