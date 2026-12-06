import { NextResponse, type NextRequest } from 'next/server';
import { openDemoGate } from '@orbit/core/next';
import { go, sameSite } from '../shared';

/** POST /demo/enter: checks the demo passcode; when right, the list of demo people opens. */
export async function POST(req: NextRequest) {
  if (!sameSite(req)) return new NextResponse('Forbidden', { status: 403 });
  const form = await req.formData();
  const ok = await openDemoGate(String(form.get('passcode') ?? '').slice(0, 200));
  return go(req, ok ? '/demo' : '/demo?wrong=1');
}
