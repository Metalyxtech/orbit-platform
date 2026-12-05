import { NextResponse, type NextRequest } from 'next/server';
import { getSession, query } from '@orbit/core/next';
import { accessiblePortals } from '@/portal-access';
import { exportFormat, exportResponse } from '@/exports/file';
import { EXPORTS } from '@/exports/registry';

export const dynamic = 'force-dynamic';

// GET /api/export/<list>?format=xlsx|csv: one of the lists in src/exports/registry.ts, as an Excel
// or CSV file. Runs as the signed-in person (same company, team and role rules as the page).

export async function GET(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const spec = Object.hasOwn(EXPORTS, kind) ? EXPORTS[kind] : undefined;
  if (!spec) return NextResponse.json({ error: 'Unknown list' }, { status: 404 });
  const session = await getSession();
  if (session.state !== 'ok') return NextResponse.json({ error: 'Sign in first' }, { status: 401 });

  const rows = await query(async (tx, ctx) => {
    if (spec.allow && !spec.allow(ctx)) return null;
    if (spec.portal && !(await accessiblePortals(tx, ctx)).includes(spec.portal)) return null;
    return spec.rows(tx, ctx);
  });
  if (!rows) return NextResponse.json({ error: 'You cannot download this list' }, { status: 403 });
  return exportResponse(spec.title, spec.columns as never, rows as never[], exportFormat(req.nextUrl.searchParams.get('format')));
}
