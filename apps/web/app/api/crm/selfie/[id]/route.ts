import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { presignDownload } from '@orbit/core/aws';
import { getSession, query } from '@orbit/core/next';
import { attendance } from '@orbit/portal-crm/server';
import { accessiblePortals } from '@/portal-access';

export const dynamic = 'force-dynamic';

/** A check-in selfie: the person's own, or anyone's for managers, HR and the CRM admin. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success || (await getSession()).state !== 'ok') return new NextResponse('Not found', { status: 404 });
  const key = await query(async (tx, ctx) => ((await accessiblePortals(tx, ctx)).includes('estatedesk') ? attendance.selfieKey(tx, ctx, id.data) : null));
  if (!key) return new NextResponse('Not found', { status: 404 });
  return NextResponse.redirect(await presignDownload(key, 300));
}
