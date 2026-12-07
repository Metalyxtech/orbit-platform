import { and, asc, eq, ne, or, like } from 'drizzle-orm';
import { DEMO_SLUG, demoUserId } from '@orbit/core/next';
import { companies, memberships, users, withTenant, type Db } from '@orbit/db';

// Who can be picked on /demo: everyone active in the demo company who is safe to sign in as.
//  - demo accounts made by Super Admin > Demo space (demo|...), and
//  - people added later in the demo company's Company admin (invited| or seed|) who have never
//    signed in for real, belong to no other company and are not Super Admin. They become demo
//    accounts the first time they are picked.
// Workers without a login (crew, nologin|) stay out: their supervisor enters their hours.

const NONE = '00000000-0000-0000-0000-000000000000';
export type DemoPerson = { id: string; name: string; title: string | null; role: string };

export async function demoCompanyId(db: Db) {
  const [c] = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(and(eq(companies.slug, DEMO_SLUG), eq(companies.status, 'active')));
  return c ?? null;
}

const pickable = or(like(users.workosUserId, 'demo|%'), like(users.workosUserId, 'invited|%'), like(users.workosUserId, 'seed|%'));

/** True when this person has an active or pending place in a company other than the demo. */
async function elsewhere(db: Db, companyId: string, userId: string) {
  const rows = await withTenant(db, { companyId: NONE, userId }, (tx) =>
    tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.userId, userId), ne(memberships.companyId, companyId), ne(memberships.status, 'removed'))),
  );
  return rows.length > 0;
}

/** The people listed on /demo. */
export async function demoPeople(db: Db, companyId: string): Promise<DemoPerson[]> {
  const rows = await withTenant(db, { companyId, userId: NONE }, (tx) =>
    tx
      .select({ id: users.id, name: users.name, title: memberships.title, role: memberships.role, workos: users.workosUserId, superAdmin: users.isSuperAdmin })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.companyId, companyId), eq(memberships.status, 'active'), pickable))
      .orderBy(asc(users.name)),
  );
  const out: DemoPerson[] = [];
  for (const r of rows) {
    if (r.superAdmin) continue;
    if (!r.workos.startsWith('demo|') && (await elsewhere(db, companyId, r.id))) continue;
    out.push({ id: r.id, name: r.name, title: r.title, role: r.role });
  }
  return out;
}

/** The person to sign in as, made a demo account if they were added in Company admin; null when not allowed. */
export async function demoAccountFor(db: Db, companyId: string, userId: string) {
  if (!(await demoPeople(db, companyId)).some((p) => p.id === userId)) return null;
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) return null;
  if (u.workosUserId.startsWith('demo|')) return u;
  const [made] = await db.update(users).set({ workosUserId: demoUserId(u.email) }).where(and(eq(users.id, u.id), eq(users.workosUserId, u.workosUserId))).returning();
  return made ?? null;
}

