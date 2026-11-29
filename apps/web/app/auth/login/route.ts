import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { authorizationUrl, type SignInProvider } from '@orbit/core/next';

const PROVIDERS: Record<string, SignInProvider> = { microsoft: 'MicrosoftOAuth', google: 'GoogleOAuth' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const state = randomBytes(16).toString('base64url');
  (await cookies()).set('orbit_oauth_state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/auth', maxAge: 600 });
  const hint = q.get('hint') === 'sign-up' ? 'sign-up' : 'sign-in';
  const provider = PROVIDERS[q.get('provider') ?? ''];
  const email = (q.get('email') ?? '').trim().toLowerCase();
  const loginHint = email.length <= 254 && EMAIL.test(email) ? email : undefined;
  return NextResponse.redirect(await authorizationUrl(state, hint, { provider, loginHint }));
}
