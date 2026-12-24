import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { KIND_COOKIE } from '@/crm/entry';
import { publicOrigin } from '@/http/public-origin';

const TO: Record<string, string> = { manufacturing: '/sign-in', production: '/sign-in', crm: '/crm' };

/** Remembers the company type picked on /start and opens its sign-in or landing page. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const to = Object.hasOwn(TO, kind) ? TO[kind] : null;
  if (to) (await cookies()).set(KIND_COOKIE, kind, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 31536000 });
  return NextResponse.redirect(new URL(to ?? '/start', publicOrigin(req)));
}
