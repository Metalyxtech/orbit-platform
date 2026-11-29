import type { Tx } from '@orbit/db';

// One line of history, from any portal: what happened, when, who did it, on which record, and the
// file when it was an upload. Every source (sources/*.ts) returns these; timeline.ts merges them.

export type ActivityKind = 'step' | 'approval' | 'rejection' | 'file' | 'submit';

export interface ActivityItem {
  id: string;
  at: Date;
  area: string;
  kind: ActivityKind;
  text: string;
  /** Record number, e.g. PR-1004, WO-1005, ENQ-2101. */
  ref: string | null;
  href: string | null;
  byId: string | null;
  /** The file name for uploads. */
  file?: string | null;
}

/** Record ids a project page is about. Sources with no ids here return nothing for a project. */
export interface ScopeIds {
  enquiry?: string[];
  request?: string[];
  workOrder?: string[];
  inspection?: string[];
  receipt?: string[];
  timesheetOwner?: string[];
}

export interface ActivityScope {
  companyId: string;
  /** Only what this person (membership) did. */
  actor?: string;
  /** Only things on these records (a project page). */
  ids?: ScopeIds;
  /** Older than this (paging). */
  before?: Date;
  /** Not older than this. */
  since?: Date;
  limit: number;
}

export type Source = (tx: Tx, s: ActivityScope) => Promise<ActivityItem[]>;

/** Approval and rejection wording, for portals that keep plain text events. */
export function kindOf(text: string): ActivityKind {
  if (/\b(reject|rejected|sent back|returned|failed|not approved|cancel)/i.test(text)) return 'rejection';
  if (/\b(approv(e|ed|es|ing)|released|passed|accepted|confirmed|won)\b/i.test(text)) return 'approval';
  if (/\b(submitted|sent to|raised)\b/i.test(text)) return 'submit';
  return 'step';
}

const missing = (err: unknown) => {
  const code = (err as { code?: string })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
  return code === '42P01' || code === '42703';
};
/** Runs one source in a savepoint: a portal whose tables are not there yet gives nothing. */
export async function safely(tx: Tx, fn: (sp: Tx) => Promise<ActivityItem[]>): Promise<ActivityItem[]> {
  try {
    return await tx.transaction((sp) => fn(sp as unknown as Tx));
  } catch (err) {
    if (missing(err)) return [];
    throw err;
  }
}
