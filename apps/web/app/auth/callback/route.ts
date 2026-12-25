import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { completeSignIn } from '@orbit/core/next';
import { crmChoice } from '@/crm/entry';

export async function GET(req: NextRequest) {
  const base = process.env.APP_BASE_URL ?? req.nextUrl.origin;
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const jar = await cookies();
  const expected = jar.get('orbit_oauth_state')?.value;
  jar.delete('orbit_oauth_state');
  const signIn = (await crmChoice()) ? '/crm/start' : '/sign-in';
  if (!code || !state || state !== expected) return NextResponse.redirect(`${base}${signIn}?error=state`);
  try {
    await completeSignIn(code);
  } catch (err) {
    console.error('sign-in failed', err);
    return NextResponse.redirect(`${base}${signIn}?error=auth`);
  }
  return NextResponse.redirect(`${base}/`);
}
