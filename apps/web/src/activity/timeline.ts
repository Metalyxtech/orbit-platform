import { and, eq, inArray } from 'drizzle-orm';
import { memberships, users, type Tx } from '@orbit/db';
import { auditSource } from './sources/audit';
import { leaveAskedSource, leaveDecidedSource } from './sources/hr';
import { productionEventsSource, productionFilesSource } from './sources/production';
import { purchaseEventsSource, purchaseFilesSource } from './sources/purchase';
import { qualityEventsSource } from './sources/quality';
import { salesEventsSource, salesFilesSource } from './sources/sales';
import { timesheetDecisionSource, timesheetSubmitSource } from './sources/timesheet';
import type { ActivityItem, ActivityScope, Source } from './types';

// One timeline from every portal, newest first, a page at a time. Each source returns its newest
// `limit` lines older than the cursor; the merged page keeps the newest `limit` of them all, so
// paging with `before` = the last line's time never skips or repeats anything.

/** Every source with its area, so a page can show one area or only files. */
const SOURCES: { area: string; files?: boolean; src: Source }[] = [
  { area: 'Sales', src: salesEventsSource },
  { area: 'Sales', files: true, src: salesFilesSource },
  { area: 'Purchase', src: purchaseEventsSource },
  { area: 'Purchase', files: true, src: purchaseFilesSource },
  { area: 'Production', src: productionEventsSource },
  { area: 'Production', files: true, src: productionFilesSource },
  { area: 'Quality', src: qualityEventsSource },
  { area: 'Timesheet', src: timesheetSubmitSource },
  { area: 'Timesheet', src: timesheetDecisionSource },
  { area: 'HR', src: leaveAskedSource },
  { area: 'HR', src: leaveDecidedSource },
  { area: 'Company', src: auditSource },
];
export const AREAS = ['Sales', 'Purchase', 'Production', 'Quality', 'Timesheet', 'HR', 'Company'];

/** Optional narrowing of a timeline: one area, only files, only approvals and rejections. */
export interface TimelineFilter {
  area?: string;
  only?: 'files' | 'decisions';
}

export type TimelineLine = ActivityItem & { by: string | null };
export interface TimelinePage {
  lines: TimelineLine[];
  /** Pass as `before` for the next (older) page; null when there is nothing older. */
  next: string | null;
}

export async function timeline(tx: Tx, scope: ActivityScope, filter: TimelineFilter = {}): Promise<TimelinePage> {
  const all: ActivityItem[] = [];
  let anyFull = false;
  // One connection per transaction: the sources run one after another. Settings, people, billing
  // and other company changes come from the change log, shown under "Company".
  for (const s of SOURCES) {
    if (filter.area && s.area !== filter.area) continue;
    if (filter.only === 'files' && !s.files) continue;
    if (filter.only === 'decisions' && s.files) continue;
    const lines = await s.src(tx, scope);
    if (lines.length >= scope.limit) anyFull = true;
    all.push(...(filter.only === 'decisions' ? lines.filter((l) => l.kind === 'approval' || l.kind === 'rejection') : lines));
  }
  const page = all.sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id)).slice(0, scope.limit);
  const ids = [...new Set(page.map((l) => l.byId).filter((x): x is string => !!x))];
  const names = ids.length
    ? new Map(
        (
          await tx
            .select({ id: memberships.id, name: users.name })
            .from(memberships)
            .innerJoin(users, eq(users.id, memberships.userId))
            .where(and(eq(memberships.companyId, scope.companyId), inArray(memberships.id, ids)))
        ).map((r) => [r.id, r.name]),
      )
    : new Map<string, string>();
  return {
    lines: page.map((l) => ({
      ...l,
      by: l.byId ? (names.get(l.byId) ?? 'Former member') : 'SteelConnect360',
    })),
    next: page.length && (page.length === scope.limit || anyFull) ? page[page.length - 1].at.toISOString() : null,
  };
}

/** Lines grouped by day, for display. */
export function byDay(lines: TimelineLine[], timeZone: string) {
  const out: { day: string; lines: TimelineLine[] }[] = [];
  for (const l of lines) {
    const day = l.at.toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone,
    });
    const last = out[out.length - 1];
    if (last?.day === day) last.lines.push(l);
    else out.push({ day, lines: [l] });
  }
  return out;
}
