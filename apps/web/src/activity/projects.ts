import { and, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { procRequests, prodMatRequests, prodReceipts, prodWorkOrders, projects, qcInspections, salesEnquiries, salesOrders, type Tx } from '@orbit/db';
import type { ScopeIds } from './types';

// What a project page is about. A job starts as a Sales enquiry and becomes an order, work
// orders, material requests, purchases and inspections; a company project (Timesheet) collects
// purchases raised for it. Each step is linked the way the portals link it.

export type ProjectKind = 'job' | 'project' | 'wo' | 'pr';
export const isProjectKind = (k: string): k is ProjectKind => ['job', 'project', 'wo', 'pr'].includes(k);

export interface ProjectInfo {
  kind: ProjectKind;
  id: string;
  title: string;
  ref: string;
  facts: { label: string; value: string }[];
  links: { label: string; ref: string; href: string; status?: string | null }[];
  ids: ScopeIds;
  /** Timesheet project id, for the hours table. */
  timesheetProjectId?: string | null;
}

const uniq = (a: (string | null | undefined)[]) => [...new Set(a.filter((x): x is string => !!x))];

/** Purchases raised for any of these orders (from Production) or labelled with any of these names. */
async function purchasesFor(tx: Tx, companyId: string, orderIds: string[], labels: string[]) {
  const or_: SQL[] = [];
  if (orderIds.length) or_.push(inArray(sql`${procRequests.header}->>'_order'`, orderIds));
  for (const l of labels.filter((x) => x && x.length >= 3)) or_.push(ilike(procRequests.project, `%${l.replace(/[%_]/g, '')}%`));
  if (!or_.length) return [];
  return tx
    .select({
      id: procRequests.id,
      number: procRequests.number,
      title: procRequests.title,
      stage: procRequests.stage,
      po: procRequests.poNo,
    })
    .from(procRequests)
    .where(and(eq(procRequests.companyId, companyId), or(...or_)))
    .limit(200);
}

async function inspectionsFor(tx: Tx, companyId: string, sourceIds: string[]) {
  if (!sourceIds.length) return [];
  return tx
    .select({
      id: qcInspections.id,
      number: qcInspections.number,
      title: qcInspections.title,
      status: qcInspections.status,
    })
    .from(qcInspections)
    .where(and(eq(qcInspections.companyId, companyId), inArray(qcInspections.sourceId, sourceIds)))
    .limit(200);
}

async function workOrderTree(tx: Tx, companyId: string, woIds: string[]) {
  const mrs = woIds.length
    ? await tx
        .select({ id: prodMatRequests.id })
        .from(prodMatRequests)
        .where(and(eq(prodMatRequests.companyId, companyId), inArray(prodMatRequests.workOrderId, woIds)))
    : [];
  const receipts = mrs.length
    ? await tx
        .select({ id: prodReceipts.id })
        .from(prodReceipts)
        .where(
          and(
            eq(prodReceipts.companyId, companyId),
            inArray(
              prodReceipts.mrId,
              mrs.map((m) => m.id),
            ),
          ),
        )
    : [];
  return { receiptIds: receipts.map((r) => r.id) };
}

export async function loadProject(tx: Tx, companyId: string, kind: ProjectKind, id: string): Promise<ProjectInfo | null> {
  if (kind === 'job') {
    const [e] = await tx
      .select()
      .from(salesEnquiries)
      .where(and(eq(salesEnquiries.companyId, companyId), eq(salesEnquiries.id, id)));
    if (!e) return null;
    const orders = await tx
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.companyId, companyId), eq(salesOrders.enquiryId, e.id)));
    const wos = orders.length
      ? await tx
          .select({
            id: prodWorkOrders.id,
            number: prodWorkOrders.number,
            title: prodWorkOrders.title,
            status: prodWorkOrders.status,
          })
          .from(prodWorkOrders)
          .where(
            and(
              eq(prodWorkOrders.companyId, companyId),
              inArray(
                prodWorkOrders.salesOrderId,
                orders.map((o) => o.id),
              ),
            ),
          )
      : [];
    const prs = await purchasesFor(
      tx,
      companyId,
      orders.map((o) => o.id),
      uniq([...orders.map((o) => o.number), e.title]),
    );
    const qcs = await inspectionsFor(tx, companyId, [...wos.map((w) => w.id), ...prs.map((p) => p.id)]);
    const { receiptIds } = await workOrderTree(
      tx,
      companyId,
      wos.map((w) => w.id),
    );
    return {
      kind,
      id,
      title: e.title,
      ref: e.number,
      facts: [
        { label: 'Stage', value: e.stage },
        ...orders.map((o) => ({
          label: 'Sales order',
          value: `${o.number} (${o.status})`,
        })),
      ],
      links: [
        {
          label: 'Enquiry',
          ref: e.number,
          href: `/sales/enquiry?id=${e.id}`,
          status: e.stage,
        },
        ...wos.map((w) => ({
          label: 'Work order',
          ref: w.number,
          href: `/production/order?id=${w.id}`,
          status: w.status,
        })),
        ...prs.map((p) => ({
          label: 'Purchase',
          ref: p.po ?? p.number,
          href: `/procurement/request?id=${p.id}`,
          status: p.stage,
        })),
        ...qcs.map((q) => ({
          label: 'Inspection',
          ref: q.number,
          href: `/quality/inspection?id=${q.id}`,
          status: q.status,
        })),
      ],
      ids: {
        enquiry: [e.id],
        workOrder: wos.map((w) => w.id),
        request: prs.map((p) => p.id),
        inspection: qcs.map((q) => q.id),
        receipt: receiptIds,
      },
    };
  }
  if (kind === 'wo') {
    const [w] = await tx
      .select()
      .from(prodWorkOrders)
      .where(and(eq(prodWorkOrders.companyId, companyId), eq(prodWorkOrders.id, id)));
    if (!w) return null;
    const prs = await purchasesFor(tx, companyId, w.salesOrderId ? [w.salesOrderId] : [], [w.number]);
    const qcs = await inspectionsFor(tx, companyId, [w.id, ...prs.map((p) => p.id)]);
    const { receiptIds } = await workOrderTree(tx, companyId, [w.id]);
    return {
      kind,
      id,
      title: w.title,
      ref: w.number,
      facts: [{ label: 'Status', value: w.status }],
      links: [
        {
          label: 'Work order',
          ref: w.number,
          href: `/production/order?id=${w.id}`,
          status: w.status,
        },
        ...prs.map((p) => ({
          label: 'Purchase',
          ref: p.po ?? p.number,
          href: `/procurement/request?id=${p.id}`,
          status: p.stage,
        })),
        ...qcs.map((q) => ({
          label: 'Inspection',
          ref: q.number,
          href: `/quality/inspection?id=${q.id}`,
          status: q.status,
        })),
      ],
      ids: {
        workOrder: [w.id],
        request: prs.map((p) => p.id),
        inspection: qcs.map((q) => q.id),
        receipt: receiptIds,
      },
    };
  }
  if (kind === 'pr') {
    const [p] = await tx
      .select()
      .from(procRequests)
      .where(and(eq(procRequests.companyId, companyId), eq(procRequests.id, id)));
    if (!p) return null;
    const qcs = await inspectionsFor(tx, companyId, [p.id]);
    return {
      kind,
      id,
      title: p.title,
      ref: p.poNo ? `${p.number} / ${p.poNo}` : p.number,
      facts: [
        { label: 'Project', value: p.project },
        { label: 'Stage', value: p.stage },
      ],
      links: [
        {
          label: 'Purchase',
          ref: p.number,
          href: `/procurement/request?id=${p.id}`,
          status: p.stage,
        },
        ...qcs.map((q) => ({
          label: 'Inspection',
          ref: q.number,
          href: `/quality/inspection?id=${q.id}`,
          status: q.status,
        })),
      ],
      ids: { request: [p.id], inspection: qcs.map((q) => q.id) },
    };
  }
  const [pj] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.companyId, companyId), eq(projects.id, id)));
  if (!pj) return null;
  const prs = await purchasesFor(tx, companyId, [], [pj.code, pj.name]);
  const qcs = await inspectionsFor(
    tx,
    companyId,
    prs.map((p) => p.id),
  );
  return {
    kind,
    id,
    title: pj.name,
    ref: pj.code,
    facts: [{ label: 'Status', value: pj.status }],
    links: [
      ...prs.map((p) => ({
        label: 'Purchase',
        ref: p.po ?? p.number,
        href: `/procurement/request?id=${p.id}`,
        status: p.stage,
      })),
      ...qcs.map((q) => ({
        label: 'Inspection',
        ref: q.number,
        href: `/quality/inspection?id=${q.id}`,
        status: q.status,
      })),
    ],
    ids: { request: prs.map((p) => p.id), inspection: qcs.map((q) => q.id) },
    timesheetProjectId: pj.id,
  };
}
