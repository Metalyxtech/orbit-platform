import { and, eq, inArray, sql } from 'drizzle-orm';
import { costCodes, projects, salesOrders, type Tx } from '@orbit/db';
import { audit } from './audit';

// A won sales order becomes a company project, so Timesheet (and Purchase) can book to it straight
// away: the same number and title, nobody types it twice. Its starting cost codes copy the
// company's usual set (the project with the most active cost codes); a company with none yet gets
// one "GEN General work" code. The admin edits both in Timesheet > Projects and cost codes.

type Who = { companyId: string; membershipId: string; requestId?: string };

/** Cost codes a new project starts with. */
async function startingCostCodes(tx: Tx, companyId: string): Promise<{ code: string; name: string }[]> {
  const [top] = await tx
    .select({ projectId: costCodes.projectId })
    .from(costCodes)
    .where(and(eq(costCodes.companyId, companyId), eq(costCodes.active, true), sql`${costCodes.projectId} is not null`))
    .groupBy(costCodes.projectId)
    .orderBy(sql`count(*) desc`, costCodes.projectId)
    .limit(1);
  if (!top?.projectId) return [{ code: 'GEN', name: 'General work' }];
  return tx
    .select({ code: costCodes.code, name: costCodes.name })
    .from(costCodes)
    .where(and(eq(costCodes.companyId, companyId), eq(costCodes.projectId, top.projectId), eq(costCodes.active, true)))
    .orderBy(costCodes.code);
}

/** Creates the projects for these sales order numbers that have none yet. Returns the codes created. */
async function createFor(tx: Tx, who: Who, orders: { number: string; title: string }[]): Promise<string[]> {
  if (!orders.length) return [];
  const have = new Set(
    (
      await tx
        .select({ code: projects.code })
        .from(projects)
        .where(
          and(
            eq(projects.companyId, who.companyId),
            inArray(
              sql`lower(${projects.code})`,
              orders.map((o) => o.number.toLowerCase()),
            ),
          ),
        )
    ).map((p) => p.code.toLowerCase()),
  );
  const todo = orders.filter((o) => !have.has(o.number.toLowerCase()));
  if (!todo.length) return [];
  const codes = await startingCostCodes(tx, who.companyId);
  for (const o of todo) {
    const [p] = await tx
      .insert(projects)
      .values({ companyId: who.companyId, code: o.number, name: o.title.slice(0, 160) })
      .returning({ id: projects.id });
    if (codes.length) await tx.insert(costCodes).values(codes.map((c) => ({ companyId: who.companyId, projectId: p.id, code: c.code, name: c.name })));
    await audit(tx, {
      companyId: who.companyId,
      actorId: who.membershipId,
      action: 'project.from_sales',
      entity: 'projects',
      entityId: p.id,
      data: { summary: [`Project ${o.number} ${o.title} added from the won sales order`, `${codes.length} starting cost codes`] },
      requestId: who.requestId,
    });
  }
  return todo.map((o) => o.number);
}

/** Called when a sales order is won. */
export function projectFromSalesOrder(tx: Tx, who: Who, order: { number: string; title: string }) {
  return createFor(tx, who, [order]);
}

/** Won sales orders that have no project yet (orders from before this, or a project code removed). */
export async function salesOrdersWithoutProject(tx: Tx, companyId: string) {
  const orders = await tx.select({ number: salesOrders.number, title: salesOrders.title }).from(salesOrders).where(eq(salesOrders.companyId, companyId)).orderBy(salesOrders.number);
  const have = new Set((await tx.select({ code: projects.code }).from(projects).where(eq(projects.companyId, companyId))).map((p) => p.code.toLowerCase()));
  return orders.filter((o) => !have.has(o.number.toLowerCase()));
}

/** Adds a project for every won sales order that has none. */
export async function projectsFromSalesOrders(tx: Tx, who: Who) {
  return createFor(tx, who, await salesOrdersWithoutProject(tx, who.companyId));
}
