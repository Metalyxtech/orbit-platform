import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import type { SessionContext } from '@orbit/core';
import { stageOf } from '@orbit/portal-crm/config';
import { costCodes, hrLeaveRequests, hrLeaveTypes, memberships, projects, timesheetEntries, timesheets, users, workflowInstances, workflowTasks, type Tx } from '@orbit/db';
import { attendance as crmAttendance, bookings as crmBookings, leads as crmLeads } from '@orbit/portal-crm/server';
import { requests as purchaseRequests, stock as purchaseStock } from '@orbit/portal-procurement/server';
import { floor, mr, stock as productionStock, workorders } from '@orbit/portal-production/server';
import { inspections } from '@orbit/portal-quality/server';
import { enquiries, orders } from '@orbit/portal-sales/server';
import { week } from '@orbit/portal-timesheet/server';
import { invoiceHistory } from '@/billing/invoices';
import { listChanges } from '@/history';
import { inboxItems } from '@/inbox';

// Every list a person can download as Excel or CSV, in one place. Each one reuses the function
// its page uses, so a download never shows more than the person can see on screen (company,
// project team and portal role rules all apply). Adding a list is one entry here.

export type Cell = string | number | null | undefined;
export interface ExportColumn<R> {
  header: string;
  value: (row: R) => Cell;
  /** Column width in Excel (characters). */
  width?: number;
}
export interface ExportSpec<R = never> {
  title: string;
  /** Portal the person must be able to open (null: any signed-in member). */
  portal: string | null;
  /** Extra check on the company role (e.g. company admin only). */
  allow?: (ctx: SessionContext) => boolean;
  rows: (tx: Tx, ctx: SessionContext) => Promise<R[]>;
  columns: ExportColumn<R>[];
}

const spec = <R,>(s: ExportSpec<R>) => s as unknown as ExportSpec<unknown>;
const day = (iso: string | Date | null | undefined) => (iso ? new Date(iso).toISOString().slice(0, 10) : '');
const yes = (b: boolean | null | undefined) => (b ? 'Yes' : '');
const admin = (ctx: SessionContext) => ctx.role === 'company_admin';
const manager = (ctx: SessionContext) => ctx.role === 'company_admin' || ctx.role === 'management';

export const EXPORTS: Record<string, ExportSpec<unknown>> = {
  // ---------- CRM ----------
  'crm-leads': spec({
    title: 'CRM leads',
    portal: 'estatedesk',
    rows: async (tx, ctx) => (await crmLeads.list(tx, ctx, {}, 20000)).rows,
    columns: [
      { header: 'Name', value: (r) => r.name, width: 24 },
      { header: 'Phone', value: (r) => r.phone, width: 18 },
      { header: 'Stage', value: (r) => stageOf(r.stage).label },
      { header: 'Source', value: (r) => r.source, width: 16 },
      { header: 'Project', value: (r) => r.project ?? '', width: 24 },
      { header: 'Requirement', value: (r) => r.requirement ?? '', width: 30 },
      { header: 'Budget', value: (r) => (r.budgetLakh ? Math.round(r.budgetLakh * 1e5) : null) },
      { header: 'With', value: (r) => r.owner ?? '', width: 20 },
      { header: 'Came in', value: (r) => day(r.createdAt), width: 12 },
    ],
  }),
  'crm-bookings': spec({
    title: 'CRM bookings',
    portal: 'estatedesk',
    rows: async (tx, ctx) => (await crmBookings.list(tx, ctx)).rows,
    columns: [
      { header: 'Booking', value: (r) => r.number, width: 12 },
      { header: 'Buyer', value: (r) => r.buyer, width: 24 },
      { header: 'Project', value: (r) => r.project, width: 24 },
      { header: 'Unit', value: (r) => r.unitNo },
      { header: 'Booked', value: (r) => day(r.bookedAt), width: 12 },
      { header: 'Value with tax', value: (r) => r.total, width: 16 },
      { header: 'Received', value: (r) => r.paid, width: 14 },
      { header: 'Due', value: (r) => r.due, width: 14 },
      { header: 'Overdue', value: (r) => r.overdue, width: 14 },
      { header: 'Status', value: (r) => (r.status === 'active' ? 'Active' : 'Cancelled') },
    ],
  }),
  'crm-checkins': spec({
    title: 'CRM check-ins this month',
    portal: 'estatedesk',
    rows: (tx, ctx) => crmAttendance.monthRows(tx, ctx),
    columns: [
      { header: 'Name', value: (r) => r.name, width: 24 },
      { header: 'Date', value: (r) => r.day, width: 12 },
      { header: 'In', value: (r) => r.in },
      { header: 'Out', value: (r) => r.out },
      { header: 'Late', value: (r) => yes(r.late) },
      { header: 'Where', value: (r) => r.place, width: 20 },
    ],
  }),

  // ---------- Timesheet ----------
  'my-timesheets': spec({
    title: 'My timesheets',
    portal: 'timesheet',
    rows: (tx, ctx) => week.history(tx, ctx, { weeks: 104 }),
    columns: [
      { header: 'Week', value: (r) => r.weekNumber, width: 8 },
      { header: 'Week starting', value: (r) => r.weekStart, width: 14 },
      { header: 'Dates', value: (r) => r.rangeLabel, width: 22 },
      { header: 'Hours', value: (r) => Number(r.total) },
      { header: 'Overtime', value: (r) => Number(r.overtime) },
      { header: 'Status', value: (r) => r.status },
    ],
  }),
  'my-time-entries': spec({
    title: 'My time entries',
    portal: 'timesheet',
    rows: async (tx, ctx) =>
      tx
        .select({ date: timesheetEntries.workDate, hours: timesheetEntries.hours, note: timesheetEntries.note, project: projects.name, code: costCodes.code, costName: costCodes.name, status: timesheets.status, week: timesheets.weekStart })
        .from(timesheetEntries)
        .innerJoin(timesheets, eq(timesheets.id, timesheetEntries.timesheetId))
        .leftJoin(projects, eq(projects.id, timesheetEntries.projectId))
        .leftJoin(costCodes, eq(costCodes.id, timesheetEntries.costCodeId))
        .where(and(eq(timesheets.membershipId, ctx.membershipId), eq(timesheets.companyId, ctx.companyId)))
        .orderBy(desc(timesheetEntries.workDate))
        .limit(20000),
    columns: [
      { header: 'Date', value: (r) => r.date, width: 12 },
      { header: 'Week starting', value: (r) => r.week, width: 14 },
      { header: 'Project', value: (r) => r.project ?? '', width: 28 },
      { header: 'Cost code', value: (r) => [r.code, r.costName].filter(Boolean).join(' '), width: 24 },
      { header: 'Hours', value: (r) => Number(r.hours) },
      { header: 'Note', value: (r) => r.note ?? '', width: 30 },
      { header: 'Week status', value: (r) => r.status },
    ],
  }),
  'timesheet-approvals': spec({
    title: 'Timesheet approvals',
    portal: 'timesheet',
    rows: async (tx, ctx) =>
      tx
        .select({ step: workflowTasks.stepName, status: workflowTasks.status, createdAt: workflowTasks.createdAt, decidedAt: workflowTasks.decidedAt, comment: workflowTasks.comment, week: timesheets.weekStart, hours: timesheets.totalHours, overtime: timesheets.overtimeHours, employee: users.name })
        .from(workflowTasks)
        .innerJoin(workflowInstances, eq(workflowInstances.id, workflowTasks.instanceId))
        .innerJoin(timesheets, eq(timesheets.id, workflowInstances.subjectId))
        .innerJoin(memberships, eq(memberships.id, timesheets.membershipId))
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(workflowTasks.companyId, ctx.companyId), eq(workflowTasks.assigneeId, ctx.membershipId)))
        .orderBy(desc(workflowTasks.createdAt))
        .limit(20000),
    columns: [
      { header: 'Employee', value: (r) => r.employee, width: 24 },
      { header: 'Week starting', value: (r) => r.week, width: 14 },
      { header: 'Hours', value: (r) => Number(r.hours) },
      { header: 'Overtime', value: (r) => Number(r.overtime) },
      { header: 'Step', value: (r) => r.step, width: 18 },
      { header: 'Decision', value: (r) => r.status },
      { header: 'Asked on', value: (r) => day(r.createdAt), width: 12 },
      { header: 'Decided on', value: (r) => day(r.decidedAt), width: 12 },
      { header: 'Comment', value: (r) => r.comment ?? '', width: 30 },
    ],
  }),
  'team-timesheets': spec({
    title: 'Team timesheets',
    portal: 'timesheet',
    allow: (ctx) => ctx.role !== 'employee',
    rows: async (tx, ctx) => {
      const since = new Date(Date.now() - 182 * 864e5).toISOString().slice(0, 10);
      // Company admins and management: everyone. Supervisors and project managers: the people who report to them.
      const team = manager(ctx)
        ? null
        : (await tx.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.companyId, ctx.companyId), eq(memberships.supervisorId, ctx.membershipId)))).map((m) => m.id);
      if (team && !team.length) return [];
      return tx
        .select({ employee: users.name, week: timesheets.weekStart, status: timesheets.status, hours: timesheets.totalHours, overtime: timesheets.overtimeHours, submittedAt: timesheets.submittedAt })
        .from(timesheets)
        .innerJoin(memberships, eq(memberships.id, timesheets.membershipId))
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(timesheets.companyId, ctx.companyId), gte(timesheets.weekStart, since), ...(team ? [inArray(timesheets.membershipId, team)] : [])))
        .orderBy(desc(timesheets.weekStart), users.name)
        .limit(50000);
    },
    columns: [
      { header: 'Employee', value: (r) => r.employee, width: 24 },
      { header: 'Week starting', value: (r) => r.week, width: 14 },
      { header: 'Hours', value: (r) => Number(r.hours) },
      { header: 'Overtime', value: (r) => Number(r.overtime) },
      { header: 'Status', value: (r) => r.status },
      { header: 'Submitted on', value: (r) => day(r.submittedAt), width: 12 },
    ],
  }),

  // ---------- Purchase ----------
  'purchase-requests': spec({
    title: 'Purchase requests',
    portal: 'procurement',
    rows: (tx, ctx) => purchaseRequests.listRequests(tx, ctx, { filter: 'all' }),
    columns: [
      { header: 'Request', value: (r) => r.number, width: 12 },
      { header: 'Title', value: (r) => r.title, width: 34 },
      { header: 'Project', value: (r) => r.project, width: 20 },
      { header: 'Requested by', value: (r) => r.requester, width: 20 },
      { header: 'Stage', value: (r) => r.stageLabel, width: 18 },
      { header: 'With', value: (r) => r.owner ?? '', width: 18 },
      { header: 'Value', value: (r) => r.value },
      { header: 'Supplier', value: (r) => r.supplier ?? '', width: 22 },
      { header: 'PO no.', value: (r) => r.poNo ?? '' },
      { header: 'Need by', value: (r) => r.needBy, width: 12 },
      { header: 'Priority', value: (r) => r.priority },
      { header: 'Late', value: (r) => yes(r.late) },
      { header: 'Raised on', value: (r) => day(r.createdAt), width: 12 },
    ],
  }),
  'purchase-stock': spec({
    title: 'Main store stock',
    portal: 'procurement',
    rows: (tx, ctx) => purchaseStock.listItems(tx, ctx),
    columns: [
      { header: 'Code', value: (r) => r.code, width: 14 },
      { header: 'Item', value: (r) => r.name, width: 34 },
      { header: 'Category', value: (r) => r.category, width: 16 },
      { header: 'Unit', value: (r) => r.unit },
      { header: 'On hand', value: (r) => r.onHand },
      { header: 'Reserved', value: (r) => r.reserved },
      { header: 'Available', value: (r) => r.available },
      { header: 'Reorder at', value: (r) => r.reorderLevel },
      { header: 'Location', value: (r) => r.location ?? '' },
      { header: 'Average cost', value: (r) => r.avgCost },
      { header: 'Value', value: (r) => r.value },
    ],
  }),
  'purchase-ledger': spec({
    title: 'Main store ledger',
    portal: 'procurement',
    rows: (tx, ctx) => purchaseStock.ledger(tx, ctx),
    columns: [
      { header: 'Date', value: (r) => day(r.at), width: 12 },
      { header: 'Code', value: (r) => r.code, width: 14 },
      { header: 'Item', value: (r) => r.name, width: 30 },
      { header: 'Type', value: (r) => r.type },
      { header: 'Quantity', value: (r) => r.qty },
      { header: 'Unit', value: (r) => r.unit },
      { header: 'Balance', value: (r) => r.balance },
      { header: 'Reference', value: (r) => r.reference ?? '', width: 22 },
      { header: 'Note', value: (r) => r.note ?? '', width: 24 },
      { header: 'By', value: (r) => r.by, width: 18 },
    ],
  }),

  // ---------- Production ----------
  'work-orders': spec({
    title: 'Work orders',
    portal: 'production',
    rows: (tx, ctx) => workorders.listWorkOrders(tx, ctx, {}),
    columns: [
      { header: 'Work order', value: (r) => r.number, width: 12 },
      { header: 'Title', value: (r) => r.title, width: 32 },
      { header: 'Customer', value: (r) => r.customer ?? '', width: 22 },
      { header: 'Trade', value: (r) => r.trade, width: 16 },
      { header: 'Quantity', value: (r) => r.qty },
      { header: 'Unit', value: (r) => r.unit },
      { header: 'Due', value: (r) => r.due ?? '', width: 12 },
      { header: 'Priority', value: (r) => r.priority },
      { header: 'Status', value: (r) => r.statusLabel, width: 16 },
      { header: 'Operations done', value: (r) => `${r.opsDone}/${r.opsTotal}` },
      { header: 'Rework', value: (r) => yes(r.rework) },
    ],
  }),
  'material-requests': spec({
    title: 'Material requests',
    portal: 'production',
    rows: (tx, ctx) => mr.listMrs(tx, ctx, { filter: 'all' }),
    columns: [
      { header: 'Request', value: (r) => r.number, width: 12 },
      { header: 'Items', value: (r) => r.items, width: 48 },
      { header: 'Requested by', value: (r) => r.by, width: 20 },
      { header: 'Status', value: (r) => r.status },
      { header: 'Purchase ref.', value: (r) => r.purchaseRef ?? '' },
      { header: 'Sent back', value: (r) => r.returnNote ?? '', width: 30 },
      { header: 'Raised on', value: (r) => day(r.at), width: 12 },
    ],
  }),
  'production-output': spec({
    title: 'Production output (90 days)',
    portal: 'production',
    rows: async (tx, ctx) => (await floor.outputLog(tx, ctx, 90)).rows,
    columns: [
      { header: 'Date', value: (r) => r.day, width: 12 },
      { header: 'Work order', value: (r) => r.number, width: 12 },
      { header: 'Title', value: (r) => r.title, width: 28 },
      { header: 'Operation', value: (r) => r.operation, width: 18 },
      { header: 'Quantity', value: (r) => r.qty },
      { header: 'Unit', value: (r) => r.unit },
      { header: 'Hours', value: (r) => r.hours },
      { header: 'Workers', value: (r) => r.workers },
      { header: 'Shift', value: (r) => r.shift ?? '' },
      { header: 'Remarks', value: (r) => r.remarks ?? '', width: 28 },
      { header: 'Reported by', value: (r) => r.by, width: 18 },
    ],
  }),
  'production-stock': spec({
    title: 'Production store stock',
    portal: 'production',
    rows: async (tx, ctx) => (await productionStock.stockList(tx, ctx)).items,
    columns: [
      { header: 'Item', value: (r) => r.name, width: 34 },
      { header: 'Unit', value: (r) => r.unit },
      { header: 'On hand', value: (r) => r.onHand },
      { header: 'Location', value: (r) => r.location ?? '' },
    ],
  }),

  // ---------- Sales ----------
  'sales-enquiries': spec({
    title: 'Sales enquiries',
    portal: 'sales',
    rows: (tx, ctx) => enquiries.listEnquiries(tx, ctx, {}),
    columns: [
      { header: 'Enquiry', value: (r) => r.number, width: 12 },
      { header: 'Title', value: (r) => r.title, width: 32 },
      { header: 'Owner', value: (r) => r.owner, width: 20 },
      { header: 'Stage', value: (r) => r.stageLabel },
      { header: 'Source', value: (r) => r.source },
      { header: 'Win chance %', value: (r) => r.probability },
      { header: 'Follow-up', value: (r) => r.followUp ?? '', width: 12 },
      { header: 'Quotation', value: (r) => r.quoteNo ?? '' },
      { header: 'Discount %', value: (r) => r.discount },
      { header: 'Net value', value: (r) => r.net },
      { header: 'Total with GST', value: (r) => r.total },
      { header: 'Late', value: (r) => yes(r.late) },
    ],
  }),
  'sales-orders': spec({
    title: 'Sales orders',
    portal: 'sales',
    rows: async (tx, ctx) => (await orders.listOrders(tx, ctx)).rows,
    columns: [
      { header: 'Order', value: (r) => r.number, width: 12 },
      { header: 'Title', value: (r) => r.title, width: 32 },
      { header: 'Customer', value: (r) => r.customer ?? '', width: 24 },
      { header: 'Owner', value: (r) => r.owner, width: 20 },
      { header: 'Value', value: (r) => Number(r.value) },
      { header: 'Advance %', value: (r) => Number(r.advancePct) },
      { header: 'Status', value: (r) => r.statusLabel },
      { header: 'Work orders', value: (r) => r.workOrders.map((w) => w.number).join(', '), width: 20 },
      { header: 'Created on', value: (r) => day(r.createdAt), width: 12 },
    ],
  }),
  'sales-invoices': spec({
    title: 'Sales invoices',
    portal: 'sales',
    rows: async (tx, ctx) => (await orders.listInvoices(tx, ctx)).rows,
    columns: [
      { header: 'Invoice', value: (r) => r.number, width: 12 },
      { header: 'Customer', value: (r) => r.customer ?? '', width: 24 },
      { header: 'Order', value: (r) => (typeof r.order === 'string' ? r.order : '') ?? '' },
      { header: 'Issued', value: (r) => r.issued, width: 12 },
      { header: 'Due', value: (r) => r.due, width: 12 },
      { header: 'Amount', value: (r) => Number(r.amount) },
      { header: 'Paid', value: (r) => Number(r.paid) },
      { header: 'Balance', value: (r) => Number(r.balance) },
      { header: 'Days overdue', value: (r) => r.overdueDays },
    ],
  }),

  // ---------- Quality ----------
  'qc-inspections': spec({
    title: 'QC inspections',
    portal: 'quality',
    rows: (tx, ctx) => inspections.listInspections(tx, ctx, { filter: 'all' }),
    columns: [
      { header: 'Inspection', value: (r) => r.number, width: 12 },
      { header: 'Title', value: (r) => r.title, width: 32 },
      { header: 'From', value: (r) => r.source },
      { header: 'Reference', value: (r) => r.sourceRef, width: 16 },
      { header: 'Party', value: (r) => r.party ?? '', width: 20 },
      { header: 'Round', value: (r) => r.round },
      { header: 'Status', value: (r) => r.statusLabel, width: 16 },
      { header: 'Result', value: (r) => r.result ?? '' },
      { header: 'Inspector', value: (r) => r.inspector, width: 18 },
      { header: 'Approved by', value: (r) => r.approver, width: 18 },
      { header: 'Created on', value: (r) => day(r.createdAt), width: 12 },
      { header: 'Approved on', value: (r) => day(r.approvedAt), width: 12 },
    ],
  }),

  // ---------- HR ----------
  'my-leave': spec({
    title: 'My leave',
    portal: 'hr',
    rows: async (tx, ctx) =>
      tx
        .select({ type: hrLeaveTypes.name, from: hrLeaveRequests.fromDate, to: hrLeaveRequests.toDate, days: hrLeaveRequests.days, status: hrLeaveRequests.status, reason: hrLeaveRequests.reason, note: hrLeaveRequests.decisionNote, at: hrLeaveRequests.createdAt })
        .from(hrLeaveRequests)
        .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequests.leaveTypeId))
        .where(and(eq(hrLeaveRequests.companyId, ctx.companyId), eq(hrLeaveRequests.membershipId, ctx.membershipId)))
        .orderBy(desc(hrLeaveRequests.fromDate)),
    columns: [
      { header: 'Leave type', value: (r) => r.type, width: 20 },
      { header: 'From', value: (r) => r.from, width: 12 },
      { header: 'To', value: (r) => r.to, width: 12 },
      { header: 'Days', value: (r) => Number(r.days) },
      { header: 'Status', value: (r) => r.status },
      { header: 'Reason', value: (r) => r.reason ?? '', width: 30 },
      { header: 'Decision note', value: (r) => r.note ?? '', width: 30 },
      { header: 'Asked on', value: (r) => day(r.at), width: 12 },
    ],
  }),

  // ---------- Management and company admin ----------
  'my-approvals': spec({
    title: 'Waiting for my approval',
    portal: null,
    rows: async (tx, ctx) => (await inboxItems(tx, ctx)).filter((i) => i.portal !== 'Messages'),
    columns: [
      { header: 'Portal', value: (r) => r.portal, width: 14 },
      { header: 'Task', value: (r) => r.title, width: 44 },
      { header: 'Details', value: (r) => r.detail, width: 44 },
      { header: 'Needs action', value: (r) => yes(r.urgent) },
    ],
  }),
  'change-history': spec({
    title: 'Change history',
    portal: null,
    allow: manager,
    rows: (tx, ctx) => listChanges(tx, ctx),
    columns: [
      { header: 'When', value: (r) => r.at.replace('T', ' ').slice(0, 16), width: 18 },
      { header: 'Area', value: (r) => r.area, width: 16 },
      { header: 'What', value: (r) => r.label, width: 30 },
      { header: 'Who', value: (r) => r.who, width: 22 },
      { header: 'Details', value: (r) => r.details.join(' · '), width: 60 },
    ],
  }),
  'company-invoices': spec({
    title: 'SteelConnect360 invoices',
    portal: null,
    allow: admin,
    rows: (tx, ctx) => invoiceHistory(tx, ctx),
    columns: [
      { header: 'Invoice no.', value: (r) => r.number, width: 18 },
      { header: 'Date', value: (r) => day(r.issuedAt), width: 12 },
      { header: 'Currency', value: (r) => r.currency },
      { header: 'Taxable value', value: (r) => r.taxable },
      { header: 'Tax', value: (r) => r.tax },
      { header: 'Tax type', value: (r) => r.taxLabel, width: 16 },
      { header: 'Total', value: (r) => r.total },
      { header: 'Service period', value: (r) => r.period, width: 26 },
      { header: 'Payment reference', value: (r) => r.reference, width: 22 },
      { header: 'Emailed to', value: (r) => r.emailedTo, width: 40 },
    ],
  }),
};

export type ExportKind = keyof typeof EXPORTS;
