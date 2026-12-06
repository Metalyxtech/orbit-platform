import type { SessionContext } from '@orbit/core';
import { companyPortalOn } from '@orbit/core/plan-portals';
import type { Tx } from '@orbit/db';

// Project documents (from the Sales portal) are readable by everyone in the company while the
// company has Sales switched on: engineering, purchase and planning see what the customer sent.

export const PROJECT_DOCS_HREF = '/manage/project-docs';

export async function projectDocsOn(tx: Tx, ctx: SessionContext) {
  return companyPortalOn(tx, ctx.companyId, 'sales');
}
