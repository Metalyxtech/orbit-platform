import { auditLog, type Queryable as Tx } from '@orbit/db';

/** Super Admin and automatic work act without a membership: no person is recorded. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

export async function audit(
  tx: Tx,
  entry: {
    companyId: string;
    actorId?: string | null;
    action: string;
    entity: string;
    entityId?: string;
    data?: unknown;
    requestId?: string;
  },
) {
  await tx.insert(auditLog).values({ ...entry, actorId: entry.actorId === NOBODY ? null : entry.actorId, data: entry.data ?? null });
}
