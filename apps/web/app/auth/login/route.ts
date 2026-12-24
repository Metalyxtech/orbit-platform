import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { authorizationUrl, type SignInProvider } from '@orbit/core/next';
import { rememberCrm } from '@/crm/entry';
import { publicHost } from '@/http/public-origin';

const PROVIDERS: Record<string, SignInProvider> = { microsoft: 'MicrosoftOAuth', google: 'GoogleOAuth' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  // Sign-in returns to APP_BASE_URL/auth/callback, which only sees cookies of that address. Started
  // on another address (www vs the Amplify one): start again there, or the check below always fails.
  const home = baseUrl();
  if (home && home.host.toLowerCase() !== publicHost(req).toLowerCase()) {
    return NextResponse.redirect(new URL(`/auth/login${req.nextUrl.search}`, home.origin));
  }
  const state = randomBytes(16).toString('base64url');
  (await cookies()).set('orbit_oauth_state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/auth', maxAge: 600 });
  // Started from the CRM's own sign-in page: come back to the CRM, with the package chosen there.
  await rememberCrm(q.get('crm'));
  const hint = q.get('hint') === 'sign-up' ? 'sign-up' : 'sign-in';
  const provider = PROVIDERS[q.get('provider') ?? ''];
  const email = (q.get('email') ?? '').trim().toLowerCase();
  const loginHint = email.length <= 254 && EMAIL.test(email) ? email : undefined;
  return NextResponse.redirect(await authorizationUrl(state, hint, { provider, loginHint }));
}

function baseUrl() {
  try {
    return process.env.APP_BASE_URL ? new URL(process.env.APP_BASE_URL) : null;
  } catch {
    return null;
  }
}
