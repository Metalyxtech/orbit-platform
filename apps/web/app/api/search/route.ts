import { NextResponse, type NextRequest } from 'next/server';
import { query } from '@orbit/core/next';
import { canSearch } from '@/activity/access';
import { search } from '@/activity/search';

export const dynamic = 'force-dynamic';

/** Type-ahead for the GM and managers: people and projects matching what was typed. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get('q') ?? '';
  try {
    const hits = await query(async (tx, ctx) => (canSearch(ctx) ? search(tx, ctx, q) : null));
    if (hits === null) return NextResponse.json({ error: 'Search is for the GM, company admins and project managers' }, { status: 403 });
    return NextResponse.json({ hits }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Search is not available right now' }, { status: 500 });
  }
}
