import type { CompanyStage } from './events';
import type { Effects } from './effects';
import type { MemberRole } from './workflow/types';

/** Everything a server action knows about the caller, resolved by the auth guard. */
export interface SessionContext {
  requestId: string;
  userId: string;
  email: string;
  name: string;
  isSuperAdmin: boolean;
  companyId: string;
  companyName: string;
  companyStage: CompanyStage;
  timezone: string;
  membershipId: string;
  role: MemberRole;
  title: string | null;
  /**
   * Set while a Super Admin works inside this company through support access: they act with the
   * company admin access of `adminName` (membershipId and role are that admin's).
   */
  support?: { adminName: string };
}

export interface ActionContext extends SessionContext {
  effects: Effects;
}

// Management sees company-wide reports like a PM sees their projects, without admin rights.
const RANK: Record<MemberRole, number> = { employee: 0, supervisor: 1, project_manager: 2, management: 2, company_admin: 3 };

export function hasRole(ctx: Pick<SessionContext, 'role'>, ...roles: MemberRole[]) {
  return roles.includes(ctx.role) || ctx.role === 'company_admin';
}

export function atLeast(ctx: Pick<SessionContext, 'role'>, role: MemberRole) {
  return RANK[ctx.role] >= RANK[role];
}

export class ForbiddenError extends Error {
  constructor(message = 'You do not have access to this') {
    super(message);
    this.name = 'ForbiddenError';
  }
}
