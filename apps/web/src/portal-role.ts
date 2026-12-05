import { portalRoleFor, readPortalRoles, type SessionContext } from '@orbit/core';
import type { Tx } from '@orbit/db';
import { portalModules } from './portals';

/** This person's role inside each portal that has portal roles (null for portals without them). */
export async function portalRolesFor(tx: Tx, ctx: SessionContext, portals: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const p of portals) {
    const m = portalModules[p]?.manifest;
    if (!m?.portalRoles) {
      out[p] = null;
      continue;
    }
    const stored = (await readPortalRoles(tx, p, [ctx.membershipId])).get(ctx.membershipId);
    out[p] = portalRoleFor(m, ctx.role, stored);
  }
  return out;
}

// Menu badges are worked out on every page, and for a manager that means reading every open
// request and work order. They are kept for a short while per person and portal, so moving
// between pages stays fast for large companies; a badge can be up to BADGE_TTL_MS behind.
const BADGE_TTL_MS = 20_000;
const badgeCache = new Map<string, { n: number; at: number }>();

/** Queue badge count per portal. */
export async function queueCounts(tx: Tx, ctx: SessionContext, portals: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const now = Date.now();
  for (const p of portals) {
    const key = `${ctx.companyId}:${ctx.membershipId}:${p}`;
    const hit = badgeCache.get(key);
    if (hit && now - hit.at < BADGE_TTL_MS) {
      out[p] = hit.n;
      continue;
    }
    out[p] = (await portalModules[p]?.queueCount?.(tx, ctx)) ?? 0;
    badgeCache.set(key, { n: out[p], at: now });
  }
  if (badgeCache.size > 20_000) for (const [k, v] of badgeCache) if (now - v.at >= BADGE_TTL_MS) badgeCache.delete(k);
  return out;
}
