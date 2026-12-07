import { createHash, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { findSecret, getSecret } from '../aws/secrets';
import { COMPANY_COOKIE, SESSION_COOKIE, type AuthIdentity } from './auth';
import { seal, unseal } from './cookie';

// Demo space: one sandbox company with made-up people, for trying every portal and workflow
// without WorkOS. Its sign-in (/demo) opens only with the passcode kept in SSM (demoPasscode), and a
// demo account can only ever open the demo company: never a real one, never Super Admin.

/** Made-up addresses: .invalid can never receive mail or be verified at WorkOS. */
export const DEMO_DOMAIN = 'demo.steelconnect360.invalid';
/** The demo company's slug (its separate space: every row of it carries its company id). */
export const DEMO_SLUG = 'demo-works';
const ID_PREFIX = 'demo|';

export const demoUserId = (email: string) => `${ID_PREFIX}${email}`;
export const isDemoIdentity = (workosUserId: string) => workosUserId.startsWith(ID_PREFIX);
export const isDemoCompany = (slug: string) => slug === DEMO_SLUG;

const GATE_COOKIE = 'orbit_demo_gate';
const GATE_HOURS = 4;
const SESSION_HOURS = 8;

/** The passcode, or null when the demo space is switched off (no passcode, or a weak one). */
export async function demoPasscode(): Promise<string | null> {
  const v = await findSecret('demoPasscode');
  return v && v.length >= 12 ? v : null;
}

const digest = (s: string) => createHash('sha256').update(s).digest();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Checks the passcode; when right, opens the demo sign-in for a few hours in this browser. */
export async function openDemoGate(passcode: string): Promise<boolean> {
  const real = await demoPasscode();
  if (!real || !timingSafeEqual(digest(passcode), digest(real))) {
    await wait(800); // slows down guessing
    return false;
  }
  const token = seal({ gate: true, exp: Date.now() + GATE_HOURS * 3_600_000 }, await getSecret('workosCookiePassword'));
  (await cookies()).set(GATE_COOKIE, token, { httpOnly: true, secure: true, sameSite: 'lax', path: '/demo', maxAge: GATE_HOURS * 3600 });
  return true;
}

/** True when this browser entered the passcode recently (and the demo space is still on). */
export async function demoGateOpen(): Promise<boolean> {
  if (!(await demoPasscode())) return false;
  const raw = (await cookies()).get(GATE_COOKIE)?.value;
  if (!raw) return false;
  const g = unseal<{ gate: boolean; exp: number }>(raw, await getSecret('workosCookiePassword'));
  return !!g?.gate && g.exp > Date.now();
}

/** Signs in as a demo person: the same sealed session a WorkOS sign-in writes. */
export async function startDemoSession(user: { workosUserId: string; email: string; name: string }) {
  if (!isDemoIdentity(user.workosUserId)) throw new Error('Not a demo account');
  const identity: AuthIdentity = { workosUserId: user.workosUserId, email: user.email, name: user.name, exp: Date.now() + SESSION_HOURS * 3_600_000 };
  const jar = await cookies();
  jar.set(SESSION_COOKIE, seal(identity, await getSecret('workosCookiePassword')), { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: SESSION_HOURS * 3600 });
  jar.delete(COMPANY_COOKIE);
}

/** True when this request is signed in as a demo person (their payments use Razorpay test mode). */
export async function demoSessionActive(): Promise<boolean> {
  try {
    const raw = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!raw) return false;
    const id = unseal<AuthIdentity>(raw, await getSecret('workosCookiePassword'));
    return !!id && isDemoIdentity(id.workosUserId) && id.exp > Date.now();
  } catch {
    return false; // no request (jobs, webhooks) or no cookie secret: not a demo session
  }
}
