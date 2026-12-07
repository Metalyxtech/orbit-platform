import { NextResponse, type NextRequest } from 'next/server';
import { demoGateOpen, getDb, startDemoSession } from '@orbit/core/next';
import { demoAccountFor, demoCompanyId } from '../people';
import { go, sameSite } from '../shared';

/** POST /demo/as: signs in as one demo person (passcode entered, active in the demo company). */
export async function POST(req: NextRequest) {
  if (!sameSite(req)) return new NextResponse('Forbidden', { status: 403 });
  if (!(await demoGateOpen())) return go(req, '/demo');
  const userId = String((await req.formData()).get('user') ?? '');
  if (!/^[0-9a-f-]{36}$/.test(userId)) return go(req, '/demo');
  const db = await getDb();
  const c = await demoCompanyId(db);
  // Demo accounts, and people added later in the demo company's Company admin (see ../people).
  const u = c ? await demoAccountFor(db, c.id, userId) : null;
  if (!u) return go(req, '/demo');
  await startDemoSession(u);
  return go(req, '/');
}
