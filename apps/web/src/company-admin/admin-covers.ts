import type { ActionContext, SessionContext } from '@orbit/core';
import type { Tx } from '@orbit/db';
import { adminCoversFor as prodCoversFor, COVER_ROLES as PROD_COVER } from '@orbit/portal-production/config';
import { admin as prodAdmin, loadConfig as prodConfig } from '@orbit/portal-production/server';
import { adminCoversFor as qcCoversFor, COVER_ROLES as QC_COVER } from '@orbit/portal-quality/config';
import { admin as qcAdmin, loadConfig as qcConfig } from '@orbit/portal-quality/server';
import { DEFAULT_ADMIN_COVERS } from '@orbit/portal-sales/config';
import { admin as salesAdmin, loadConfig as salesConfig } from '@orbit/portal-sales/server';
import { ACTING_ROLES as PROC_ACTING, adminCoversFor as procCoversFor } from '@orbit/portal-procurement/config';
import { admin as procAdmin, loadConfig as procConfig, team as procTeam } from '@orbit/portal-procurement/server';

// A company admin can take any approving role in a portal: they "cover" it. Each portal keeps its
// own list of what its admins cover (and by default covers what nobody holds); this file only
// reads and changes those lists for the Approval workflows page, through each portal's own server.

type Api = {
  /** Roles a company admin can cover in this portal. */
  roles: readonly string[];
  /** Each company admin and the roles they cover now. */
  read: (tx: Tx, ctx: SessionContext) => Promise<{ id: string; covers: string[] }[]>;
  write: (tx: Tx, ctx: ActionContext, membershipId: string, roles: string[]) => Promise<unknown>;
  /** The same as `read`, from the portal's settings alone and the roles others hold (one query, for pages that already have everyone). */
  quick: (tx: Tx, companyId: string, admins: string[], held: string[]) => Promise<[string, string[]][]>;
};

const API: Record<string, Api> = {
  production: {
    roles: PROD_COVER,
    read: async (tx, ctx) => (await prodAdmin.productionTeam(tx, ctx)).filter((p) => p.companyRole === 'company_admin').map((p) => ({ id: p.membershipId, covers: p.covers })),
    write: (tx, ctx, id, roles) => prodAdmin.saveProductionAdmin(tx, ctx, { team: [{ membershipId: id, covers: roles as (typeof PROD_COVER)[number][] }] }),
    quick: async (tx, companyId, admins, held) => {
      const cfg = await prodConfig(tx, companyId);
      return admins.map((id) => [id, prodCoversFor(cfg, id, held)]);
    },
  },
  quality: {
    roles: QC_COVER,
    read: async (tx, ctx) => (await qcAdmin.qualityTeam(tx, ctx)).filter((p) => p.companyRole === 'company_admin').map((p) => ({ id: p.membershipId, covers: p.covers })),
    write: (tx, ctx, id, roles) => qcAdmin.saveQualityAdmin(tx, ctx, { team: [{ membershipId: id, covers: roles as (typeof QC_COVER)[number][] }] }),
    quick: async (tx, companyId, admins, held) => {
      const cfg = await qcConfig(tx, companyId);
      return admins.map((id) => [id, qcCoversFor(cfg, id, held)]);
    },
  },
  sales: {
    roles: ['exec', 'estimator', 'manager', 'gm', 'accounts'],
    read: async (tx, ctx) => (await salesAdmin.salesTeam(tx, ctx)).filter((p) => p.companyRole === 'company_admin').map((p) => ({ id: p.membershipId, covers: p.covers })),
    write: (tx, ctx, id, roles) => salesAdmin.saveSalesAdmin(tx, ctx, { team: [{ membershipId: id, covers: roles as ('exec' | 'estimator' | 'manager' | 'gm' | 'accounts')[] }] }),
    quick: async (tx, companyId, admins) => {
      const cfg = await salesConfig(tx, companyId);
      return admins.map((id) => [id, cfg.adminCovers[id] ?? DEFAULT_ADMIN_COVERS]);
    },
  },
  procurement: {
    roles: PROC_ACTING.map((r) => r.id),
    read: async (tx, ctx) => (await procTeam.purchaseTeam(tx, ctx)).filter((p) => p.companyRole === 'company_admin').map((p) => ({ id: p.membershipId, covers: p.covers })),
    write: (tx, ctx, id, roles) => procAdmin.setAdminCovers(tx, ctx, { membershipId: id, roles }),
    quick: async (tx, companyId, admins, held) => {
      const cfg = await procConfig(tx, companyId);
      return admins.map((id) => [id, procCoversFor(cfg, id, held)]);
    },
  },
};

/** Roles an admin can cover in a portal (empty: the portal has no covers). */
export const coverableRoles = (portal: string): readonly string[] => API[portal]?.roles ?? [];

/** Company admins and the roles they cover in a portal (empty when the portal is not ready). */
export async function adminCoversIn(tx: Tx, ctx: SessionContext, portal: string): Promise<Map<string, string[]>> {
  const api = API[portal];
  if (!api) return new Map();
  const rows = await tx.transaction((sp) => api.read(sp, ctx)).catch(() => []);
  return new Map(rows.map((r) => [r.id, r.covers]));
}

/**
 * The same as adminCoversIn, without reading the portal's team again: `admins` are the company admins,
 * `held` the roles other people with the portal hold there (the page already has both).
 */
export async function adminCoversQuick(tx: Tx, companyId: string, portal: string, admins: string[], held: string[]): Promise<Map<string, string[]>> {
  const api = API[portal];
  if (!api || !admins.length) return new Map();
  // Settings tables are part of every portal since its first migration: no savepoint needed (one round trip, not three).
  const rows = await api.quick(tx, companyId, admins, held);
  return new Map(rows);
}

/** Puts a company admin on (or takes them off) one role in a portal, keeping their other covers. */
export async function setAdminCover(tx: Tx, ctx: ActionContext, raw: { membershipId: string; portal: string; role: string; on: boolean }) {
  if (ctx.role !== 'company_admin') throw new Error('Only a company admin can change approval workflows');
  const api = API[raw.portal];
  if (!api || !api.roles.includes(raw.role)) throw new Error('An admin cannot take this role here');
  const now = (await adminCoversIn(tx, ctx, raw.portal)).get(raw.membershipId);
  if (!now) throw new Error('Only a company admin can take this role');
  const next = raw.on ? [...new Set([...now, raw.role])] : now.filter((r) => r !== raw.role);
  await api.write(tx, ctx, raw.membershipId, next);
  return { ok: true as const };
}
