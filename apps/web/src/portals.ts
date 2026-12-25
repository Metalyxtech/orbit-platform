import type { ReactNode } from 'react';
import type { SessionContext } from '@orbit/core';
import type { ApprovalFlow, PortalManifest } from '@orbit/core/portals';
import type { Tx } from '@orbit/db';
import { crmManifest } from '@orbit/portal-crm/manifest';
import { crmRoutes } from '@orbit/portal-crm/routes';
import { approvalFlows as crmFlows, queue as crmQueue } from '@orbit/portal-crm/server';
import { custom1Manifest } from '@orbit/portal-custom-1/manifest';
import { custom1Routes } from '@orbit/portal-custom-1/routes';
import { procurementManifest } from '@orbit/portal-procurement/manifest';
import { procurementRoutes } from '@orbit/portal-procurement/routes';
import { approvalFlows as procFlows, requests as procRequests } from '@orbit/portal-procurement/server';
import { productionManifest } from '@orbit/portal-production/manifest';
import { productionRoutes } from '@orbit/portal-production/routes';
import { approvalFlows as productionFlows, queue as productionQueue } from '@orbit/portal-production/server';
import { qualityManifest } from '@orbit/portal-quality/manifest';
import { qualityRoutes } from '@orbit/portal-quality/routes';
import { approvalFlows as qualityFlows, queue as qualityQueue } from '@orbit/portal-quality/server';
import { hrManifest } from '@orbit/portal-hr/manifest';
import { hrRoutes } from '@orbit/portal-hr/routes';
import { approvalFlows as hrFlows, leave as hrLeave } from '@orbit/portal-hr/server';
import { salesManifest } from '@orbit/portal-sales/manifest';
import './quality-bridge';
import './accounting/bridge';
import { salesRoutes } from '@orbit/portal-sales/routes';
import { approvalFlows as salesFlows, queue as salesQueue } from '@orbit/portal-sales/server';
import { timesheetManifest } from '@orbit/portal-timesheet/manifest';
import { timesheetRoutes } from '@orbit/portal-timesheet/routes';
import { approvalFlows as timesheetFlows, approvals, roster } from '@orbit/portal-timesheet/server';

type Screen = (props: { searchParams: Record<string, string | string[] | undefined> }) => Promise<ReactNode>;

/** One thing waiting for the signed-in person (shown in the notification pop-up). */
export interface InboxItem {
  id: string;
  portal: string;
  title: string;
  detail: string;
  href: string;
  urgent?: boolean;
}

export interface PortalModule {
  manifest: PortalManifest;
  routes: Record<string, Screen>;
  /** Number shown on the menu badge (things waiting for this person). */
  queueCount?: (tx: Tx, ctx: SessionContext) => Promise<number>;
  /** The items behind that count, for the notification pop-up. */
  inboxItems?: (tx: Tx, ctx: SessionContext) => Promise<InboxItem[]>;
  /** Who approves what in this portal (Company admin > Approval workflows). */
  approvalFlows?: (tx: Tx, companyId: string) => Promise<ApprovalFlow[]>;
}

/** Portal registry: add new portals here (copy portals/_template). */
export const portalModules: Record<string, PortalModule> = {
  timesheet: {
    approvalFlows: timesheetFlows,
    manifest: timesheetManifest,
    routes: timesheetRoutes,
    queueCount: (tx, ctx) => (ctx.role === 'employee' ? Promise.resolve(0) : approvals.countMine(tx, ctx)),
    inboxItems: async (tx, ctx) =>
      ctx.role === 'employee'
        ? []
        : [
            ...(await approvals.mine(tx, ctx)).map((r) => ({
              id: `ts:${r.taskId}`,
              portal: 'Timesheet',
              title: `Approve ${r.employee}, week ${r.week}`,
              detail: `${r.total.toFixed(1)} h · ${r.stepLabel}${r.overdue ? ' · overdue' : ''}`,
              href: '/timesheet/approvals',
              urgent: r.overdue,
            })),
            // Overtime asked for in advance by people this person rosters.
            ...(ctx.role === 'management' ? [] : await tx.transaction((sp) => roster.otQueue(sp, ctx)).catch(() => [])).map((r) => ({
              id: `ot:${r.id}`,
              portal: 'Timesheet',
              title: `Overtime request: ${r.name}`,
              detail: `${r.hours} h on ${r.dateLabel}`,
              href: '/timesheet/overtime',
            })),
          ],
  },
  procurement: {
    approvalFlows: procFlows,
    manifest: procurementManifest,
    routes: procurementRoutes,
    queueCount: (tx, ctx) => procRequests.countMyQueue(tx, ctx),
    inboxItems: async (tx, ctx) =>
      (await procRequests.myQueue(tx, ctx)).map((r) => ({
        id: `pr:${r.id}:${r.stage}`,
        portal: 'Purchase',
        title: `${r.number} ${r.title}`,
        detail: `${r.stageLabel} · waiting ${r.daysInStage} d${r.late ? ' · past need-by' : ''}`,
        href: `/procurement/request?id=${r.id}`,
        urgent: r.late,
      })),
  },
  sales: {
    approvalFlows: salesFlows,
    manifest: salesManifest,
    routes: salesRoutes,
    queueCount: (tx, ctx) => salesQueue.countMyQueue(tx, ctx),
    inboxItems: async (tx, ctx) => (await salesQueue.myQueue(tx, ctx)).map((i) => ({ ...i, id: `sl:${i.id}`, portal: 'Sales' })),
  },
  production: {
    approvalFlows: productionFlows,
    manifest: productionManifest,
    routes: productionRoutes,
    queueCount: (tx, ctx) => productionQueue.countMyQueue(tx, ctx),
    inboxItems: async (tx, ctx) => (await productionQueue.myQueue(tx, ctx)).map((i) => ({ ...i, id: `pd:${i.id}`, portal: 'Production' })),
  },
  quality: {
    approvalFlows: qualityFlows,
    manifest: qualityManifest,
    routes: qualityRoutes,
    queueCount: (tx, ctx) => qualityQueue.countMyQueue(tx, ctx),
    inboxItems: async (tx, ctx) => (await qualityQueue.myQueue(tx, ctx)).map((i) => ({ ...i, id: `qa:${i.id}`, portal: 'Quality' })),
  },
  hr: {
    approvalFlows: hrFlows,
    manifest: hrManifest,
    routes: hrRoutes,
    queueCount: (tx, ctx) => hrLeave.countQueue(tx, ctx),
    inboxItems: async (tx, ctx) =>
      (await tx.transaction((sp) => hrLeave.leaveQueue(sp, ctx)).catch(() => [])).map((r) => ({
        id: `hr:${r.id}`,
        portal: 'HR',
        title: `Leave request: ${r.name}`,
        detail: `${r.type}, ${r.days} ${r.days === 1 ? 'day' : 'days'} from ${r.from}`,
        href: '/hr/leave',
      })),
  },
  // The separate CRM for property companies (landing page /crm, app at /estatedesk).
  estatedesk: {
    approvalFlows: crmFlows,
    manifest: crmManifest,
    routes: crmRoutes,
    queueCount: (tx, ctx) => crmQueue.countMyQueue(tx, ctx),
    inboxItems: async (tx, ctx) => (await crmQueue.myQueue(tx, ctx)).map((i) => ({ ...i, id: `crm:${i.id}`, portal: 'CRM' })),
  },
  // Custom portals: one per custom customer, each in its own folder (portals/custom-*).
  'custom-1': { manifest: custom1Manifest, routes: custom1Routes },
};

/** Built for one customer: hidden from sign-up, plans and portal requests (Super Admin turns it on). */
export const isCustomPortal = (id: string) => !!portalModules[id]?.manifest.custom;
/** The normal portals every customer can choose. */
export const standardPortals = () => Object.values(portalModules).filter((m) => !m.manifest.custom);

export const BRAND = 'SteelConnect360';
