import { WorkOS } from '@workos-inc/node';
import { cookies } from 'next/headers';
import { getSecret } from '../aws/secrets';
import { seal, unseal } from './cookie';

export const SESSION_COOKIE = 'orbit_session';
export const DEV_COOKIE = 'orbit_dev_user';
const SESSION_HOURS = 12;

export interface AuthIdentity {
  workosUserId: string;
  email: string;
  name: string;
  organizationId?: string;
  sessionId?: string;
  exp: number;
}

/** Local-only shortcut: pick a seeded user without WorkOS. Never active outside APP_STAGE=local. */
export const devAuthEnabled = () =>
  process.env.APP_STAGE === 'local' &&
  process.env.APP_AUTH_MODE === 'dev' &&
  // Belt and braces: a mis-set APP_STAGE on a hosted runtime must not open the dev sign-in.
  !process.env.AWS_LAMBDA_FUNCTION_NAME &&
  !process.env.AWS_EXECUTION_ENV &&
  !process.env.VERCEL;

let workos: Promise<WorkOS> | undefined;
export function getWorkOS() {
  workos ??= getSecret('workosApiKey').then(
    (key) => new WorkOS(key, { clientId: process.env.NEXT_PUBLIC_WORKOS_CLIENT_ID }),
  );
  return workos;
}

const redirectUri = () => `${process.env.APP_BASE_URL}/auth/callback`;

export type SignInProvider = 'MicrosoftOAuth' | 'GoogleOAuth';

/**
 * Where to send someone to sign in. With no provider they land on the AuthKit page (all methods);
 * a provider goes straight to Microsoft or Google. `loginHint` pre-fills the email on AuthKit.
 */
export async function authorizationUrl(
  state: string,
  screenHint?: 'sign-up' | 'sign-in',
  opts: { provider?: SignInProvider; loginHint?: string } = {},
) {
  const w = await getWorkOS();
  return w.userManagement.getAuthorizationUrl({
    provider: opts.provider ?? 'authkit',
    clientId: process.env.NEXT_PUBLIC_WORKOS_CLIENT_ID!,
    redirectUri: redirectUri(),
    state,
    ...(opts.provider ? {} : { screenHint, loginHint: opts.loginHint }),
  });
}

/** Exchanges the AuthKit code and writes our own sealed session cookie. */
export async function completeSignIn(code: string): Promise<AuthIdentity> {
  const w = await getWorkOS();
  const res = await w.userManagement.authenticateWithCode({
    code,
    clientId: process.env.NEXT_PUBLIC_WORKOS_CLIENT_ID!,
  });
  // Accounts are matched to invited people by email, so the address must be proven.
  if (!res.user.emailVerified) throw new Error('Email address is not verified');
  const sid = JSON.parse(Buffer.from(res.accessToken.split('.')[1], 'base64url').toString()).sid as string | undefined;
  const identity: AuthIdentity = {
    workosUserId: res.user.id,
    email: res.user.email.toLowerCase(),
    name: [res.user.firstName, res.user.lastName].filter(Boolean).join(' ') || res.user.email,
    organizationId: res.organizationId,
    sessionId: sid,
    exp: Date.now() + SESSION_HOURS * 3_600_000,
  };
  const password = await getSecret('workosCookiePassword');
  (await cookies()).set(SESSION_COOKIE, seal(identity, password), {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_HOURS * 3600,
  });
  return identity;
}

export async function readIdentity(): Promise<AuthIdentity | null> {
  const jar = await cookies();
  if (devAuthEnabled()) {
    const email = jar.get(DEV_COOKIE)?.value;
    return email
      ? { workosUserId: `dev|${email}`, email, name: email, exp: Date.now() + 3_600_000 }
      : null;
  }
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (!raw) return null;
  const identity = unseal<AuthIdentity>(raw, await getSecret('workosCookiePassword'));
  return identity && identity.exp > Date.now() ? identity : null;
}

/** The company a person chose to work in (people in several companies). Cleared at sign-out. */
export const COMPANY_COOKIE = 'orbit_company';

/**
 * Super Admin support access: the company a Super Admin has entered (Super Admin > company >
 * Enter company as admin). Honoured only for a real Super Admin; expires after SUPPORT_HOURS and
 * is cleared by "Leave company" and at sign-out.
 */
export const SUPPORT_COOKIE = 'orbit_support';
export const SUPPORT_HOURS = 4;

/** Clears our cookie and returns the WorkOS logout URL (ends the AuthKit session too). */
export async function signOutUrl(): Promise<string> {
  const identity = await readIdentity();
  const jar = await cookies();
  // Expired with the same flags they were set with: a browser can ignore a plain delete of a
  // Secure cookie, which left people signed in after pressing Sign out.
  const gone = { path: '/', maxAge: 0, expires: new Date(0), secure: true, httpOnly: true, sameSite: 'lax' as const };
  jar.set(SESSION_COOKIE, '', gone);
  jar.set(DEV_COOKIE, '', gone);
  // Someone in several companies is asked again which one to open at the next sign-in.
  jar.set(COMPANY_COOKIE, '', gone);
  jar.set(SUPPORT_COOKIE, '', gone);
  if (identity?.sessionId && !devAuthEnabled()) {
    const w = await getWorkOS();
    return w.userManagement.getLogoutUrl({ sessionId: identity.sessionId, returnTo: process.env.APP_BASE_URL });
  }
  // Demo people go back to the demo list to pick someone else (the passcode stays entered).
  if (identity?.workosUserId.startsWith('demo|')) return '/demo';
  return '/sign-in';
}
