import { and, eq, like } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { DEMO_SLUG, demoGateOpen, getDb, startDemoSession } from '@orbit/core/next';
import { companies, memberships, users, withTenant } from '@orbit/db';
import { go, sameSite } from '../shared';

/** POST /demo/as: signs in as one demo person (passcode entered, active in the demo company). */
export async function POST(req: NextRequest) {
  if (!sameSite(req)) return new NextResponse('Forbidden', { status: 403 });
  if (!(await demoGateOpen())) return go(req, '/demo');
  const userId = String((await req.formData()).get('user') ?? '');
  if (!/^[0-9a-f-]{36}$/.test(userId)) return go(req, '/demo');
  const db = await getDb();
  const [u] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), like(users.workosUserId, 'demo|%')));
  const [c] = await db
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.slug, DEMO_SLUG), eq(companies.status, 'active')));
  if (!u || !c) return go(req, '/demo');
  const [m] = await withTenant(db, { companyId: c.id, userId: u.id }, (tx) =>
    tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.companyId, c.id), eq(memberships.userId, u.id), eq(memberships.status, 'active'))),
  );
  if (!m) return go(req, '/demo');
  await startDemoSession(u);
  return go(req, '/');
}
