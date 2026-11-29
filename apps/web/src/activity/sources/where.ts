import { and, eq, gte, inArray, lt, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { ActivityScope } from '../types';

/**
 * The common filter of every source: company, person, time window, and (on a project page) the
 * record ids. Returns null when the page is about records this source has none of.
 */
export function scopeWhere(
  s: ActivityScope,
  cols: {
    company: PgColumn;
    at: PgColumn;
    by?: PgColumn | null;
    record?: PgColumn;
  },
  ids?: string[] | undefined,
): SQL | null {
  const parts: (SQL | undefined)[] = [eq(cols.company, s.companyId)];
  if (s.ids) {
    if (!cols.record || !ids?.length) return null;
    parts.push(inArray(cols.record, ids));
  }
  if (s.actor) {
    if (!cols.by) return null;
    parts.push(eq(cols.by, s.actor));
  }
  if (s.before) parts.push(lt(cols.at, s.before));
  if (s.since) parts.push(gte(cols.at, s.since));
  return and(...parts) ?? null;
}
