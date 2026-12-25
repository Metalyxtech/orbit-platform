import { and, eq, sql } from 'drizzle-orm';
import { headers, cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { ZodError } from 'zod';
import { companies, memberships, users, withTenant, type Tx } from '@orbit/db';
import { Effects } from '../effects';
import { uuidv7 } from '../events';
import type { ActionContext, SessionContext } from '../session';
import { WorkflowConflictError } from '../workflow/types';
import { COMPANY_COOKIE, devAuthEnabled, readIdentity, SUPPORT_COOKIE } from './auth';
import { getDb } from './db';
import { isDemoCompany, isDemoIdentity } from './demo';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';

export type SessionState =
  | { state: 'signed_out' }
  | { state: 'no_company'; userId: string; email: string; name: string; isSuperAdmin: boolean }
  | { state: 'pending'; companyName: string; isSuperAdmin: boolean; blocked: boolean }
  | { state: 'ok'; ctx: SessionContext; companies: { id: string; name: string; role: string }[] };

/** Resolves who is calling and which company they act in. Cached per request. */
export const getSession = cache(async (): Promise<SessionState> => {
  const identity = await readIdentity();
  if (!identity) return { state: 'signed_out' };
  const db = await getDb();

  // users has no RLS: it is identity, not tenant data.
  let [user] = await db
    .select()
    .from(users)
    .where(devAuthEnabled() ? eq(users.email, identity.email) : eq(users.workosUserId, identity.workosUserId));
  // A demo account only ever opens the demo company (and is never Super Admin, never created here).
  const demo = isDemoIdentity(identity.workosUserId);
  if (!user && !devAuthEnabled() && !demo) {
    // First sign-in. An admin may have pre-created the user by email (invite / seed).
    [user] = await db
      .insert(users)
      .values({ workosUserId: identity.workosUserId, email: identity.email, name: identity.name })
      .onConflictDoUpdate({
        target: users.email,
        set: { workosUserId: identity.workosUserId },
        // Link only rows that still hold a placeholder id (seed| / invited|). A row already bound to a
        // real WorkOS user is never re-bound to a different one that merely shares the email.
        setWhere: sql`${users.workosUserId} not like 'user\\_%'`,
      })
      .returning();
  }
  if (!user) return { state: 'signed_out' };
  if (demo) user = { ...user, isSuperAdmin: false };

  // A Super Admin who entered a company (support access) works there as its company admin.
  if (user.isSuperAdmin) {
    const support = await supportSession(db, user);
    if (support) return support;
  }

  // RLS lets a user see their own memberships in any company (app.user_id).
  const all = await withTenant(db, { companyId: NO_COMPANY, userId: user.id }, (tx) =>
    tx
      .select({ m: memberships, c: companies })
      .from(memberships)
      .innerJoin(companies, eq(companies.id, memberships.companyId))
      .where(eq(memberships.userId, user.id)),
  );
  // A removed membership is history only: the person counts as having no company there.
  const rows = all.filter((r) => r.m.status !== 'removed' && (!demo || isDemoCompany(r.c.slug)));
  const active = rows.filter((r) => r.m.status === 'active' && r.c.status === 'active');
  // A demo account outside an open demo company cannot register or join anything.
  if (demo && active.length === 0) return { state: 'signed_out' };
  if (active.length === 0) {
    const pending = rows.find((r) => r.m.status === 'pending' || r.c.status === 'pending');
    // A disabled membership or a suspended company must not fall through to "register a new company".
    const blocked = rows.find((r) => r.m.status === 'disabled' || r.c.status === 'suspended');
    return pending || blocked
      ? { state: 'pending', companyName: (pending ?? blocked)!.c.name, isSuperAdmin: user.isSuperAdmin, blocked: !pending }
      : { state: 'no_company', userId: user.id, email: user.email, name: user.name, isSuperAdmin: user.isSuperAdmin };
  }

  const chosen = (await cookies()).get(COMPANY_COOKIE)?.value;
  const pick =
    active.find((r) => r.c.id === chosen) ??
    active.find((r) => identity.organizationId && r.c.workosOrgId === identity.organizationId) ??
    active[0];
  const h = await headers();
  return {
    state: 'ok',
    companies: active.map((r) => ({ id: r.c.id, name: r.c.name, role: r.m.role })),
    ctx: {
      requestId: h.get('x-amzn-trace-id') ?? h.get('x-vercel-id') ?? uuidv7(),
      userId: user.id,
      email: user.email,
      name: user.name,
      isSuperAdmin: user.isSuperAdmin,
      companyId: pick.c.id,
      companyName: pick.c.name,
      companyStage: pick.c.stage,
      timezone: pick.c.timezone,
      membershipId: pick.m.id,
      role: pick.m.role,
      title: pick.m.title,
    },
  };
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Support access: the company in the Super Admin's support cookie, entered with the access of its
 * longest-standing active company admin (their membership, so every portal and setting works).
 * The Super Admin stays themselves (user id, name), so the audit trail shows who did it.
 * Null when there is no cookie, or the company is not active or has no active admin.
 */
async function supportSession(db: Awaited<ReturnType<typeof getDb>>, user: typeof users.$inferSelect): Promise<SessionState | null> {
  const companyId = (await cookies()).get(SUPPORT_COOKIE)?.value;
  if (!companyId || !UUID.test(companyId)) return null;
  const [row] = await withTenant(db, { companyId, userId: user.id }, (tx) =>
    tx
      .select({ m: memberships, c: companies, admin: users.name })
      .from(memberships)
      .innerJoin(companies, eq(companies.id, memberships.companyId))
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.companyId, companyId), eq(memberships.role, 'company_admin'), eq(memberships.status, 'active'), eq(companies.status, 'active')))
      .orderBy(memberships.createdAt)
      .limit(1),
  );
  if (!row) return null;
  const h = await headers();
  return {
    state: 'ok',
    companies: [{ id: row.c.id, name: row.c.name, role: row.m.role }],
    ctx: {
      requestId: h.get('x-amzn-trace-id') ?? h.get('x-vercel-id') ?? uuidv7(),
      userId: user.id,
      email: user.email,
      name: user.name,
      isSuperAdmin: true,
      companyId: row.c.id,
      companyName: row.c.name,
      companyStage: row.c.stage,
      timezone: row.c.timezone,
      membershipId: row.m.id,
      role: row.m.role,
      title: 'Super Admin (support)',
      support: { adminName: row.admin },
    },
  };
}

/** For pages: sends people to sign-in, registration or the pending screen as needed. */
export async function requireSession(): Promise<SessionContext> {
  const s = await getSession();
  if (s.state === 'signed_out') redirect('/sign-in');
  if (s.state === 'pending') redirect('/pending');
  if (s.state === 'no_company') redirect(s.isSuperAdmin ? '/super-admin' : '/register');
  return s.ctx;
}

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string; conflict?: boolean };

const SERVER_ERROR = "Couldn't save. Your changes are kept here; we'll retry in a few seconds.";

function userMessage(err: unknown): string {
  if (err instanceof ZodError) return err.issues[0]?.message ?? 'Check the values you entered';
  // Database / SDK errors carry a code or are not ours: never show their text.
  if (err instanceof Error && !('code' in err) && (err.constructor === Error || err.name === 'ForbiddenError')) {
    return err.message;
  }
  return SERVER_ERROR;
}

type ActionGate = (tx: Tx, ctx: ActionContext) => Promise<void>;
// On globalThis so every bundle that loads this module shares the one gate set at start-up.
const GATE = Symbol.for('orbit.action.gate');
const gateBox = globalThis as unknown as Record<symbol, ActionGate | undefined>;

/**
 * Sets a check that runs before every server action (the app uses it to stop changes once a
 * company's subscription period has ended). It throws a plain Error to refuse the action.
 */
export function registerActionGate(gate: ActionGate) {
  gateBox[GATE] = gate;
}

type PortalGate = (tx: Tx, ctx: ActionContext, portal: string) => Promise<boolean>;
const PORTAL_GATE = Symbol.for('orbit.action.portalGate');
const portalGateBox = globalThis as unknown as Record<symbol, PortalGate | undefined>;

/**
 * Sets the check that decides whether this person may use a portal (switched on for the company and
 * given to them). The app registers the same rule its portal pages use, so actions and pages agree.
 */
export function registerPortalGate(gate: PortalGate) {
  portalGateBox[PORTAL_GATE] = gate;
}

/** Who is being added: their company role, and whether they are a worker without a login. */
export interface PersonToAdd {
  role: string;
  /** A worker without a login (their supervisor enters their hours): billed at a share of a seat. */
  noLogin?: boolean;
  /** A worker without a login who is being given one: now takes a full seat. */
  fromNoLogin?: boolean;
}
type PersonGate = (tx: Tx, ctx: ActionContext, who: PersonToAdd) => Promise<void>;
const PERSON_GATE = Symbol.for('orbit.action.personGate');
const personGateBox = globalThis as unknown as Record<symbol, PersonGate | undefined>;

/**
 * Sets the check run before a portal adds a person to the company (the app checks the plan's
 * people limit and paid seats). It throws a plain Error to refuse.
 */
export function registerPersonGate(gate: PersonGate) {
  personGateBox[PERSON_GATE] = gate;
}

/** Throws unless the company's plan has room for one more person. Refuses when no check is registered. */
export async function assertCanAddPerson(tx: Tx, ctx: ActionContext, who: PersonToAdd = { role: 'employee' }) {
  const gate = personGateBox[PERSON_GATE];
  if (!gate) throw new Error('Adding people is not available right now. Please try again in a minute.');
  await gate(tx, ctx, who);
}

/**
 * A portal's server action: like runAction, but refused unless the person may use that portal.
 * Server actions can be called directly (their ids are in the page JavaScript), so the portal pages'
 * own access check is not enough on its own. Refuses when no gate is registered (fails closed).
 */
export async function runPortalAction<T>(portal: string, fn: (tx: Tx, ctx: ActionContext) => Promise<T>, opts: { always?: boolean } = {}) {
  return runAction(async (tx, ctx) => {
    const gate = portalGateBox[PORTAL_GATE];
    if (!gate || !(await gate(tx, ctx, portal))) throw new Error('You do not have access to this portal. Ask your company admin.');
    return fn(tx, ctx);
  }, opts);
}

/**
 * Runs a server action as the signed-in member: one RLS-scoped transaction, then the
 * outbox publish and timers after commit. `always` skips the action gate (paying for a plan).
 */
export async function runAction<T>(fn: (tx: Tx, ctx: ActionContext) => Promise<T>, opts: { always?: boolean } = {}): Promise<ActionResult<T>> {
  const session = await requireSession();
  const db = await getDb();
  const ctx: ActionContext = { ...session, effects: new Effects() };
  const scope = { companyId: ctx.companyId, userId: ctx.userId };
  try {
    const data = await withTenant(db, scope, async (tx) => {
      if (!opts.always) await gateBox[GATE]?.(tx, ctx);
      return fn(tx, ctx);
    });
    await ctx.effects.flush(db, scope);
    return { ok: true, data };
  } catch (err) {
    if (err instanceof WorkflowConflictError) return { ok: false, error: err.message, conflict: true };
    console.error(JSON.stringify({ requestId: ctx.requestId, error: String(err), stack: (err as Error)?.stack }));
    return { ok: false, error: userMessage(err) };
  }
}

/** Read-only tenant query for server components. Throws on error (error boundary shows it). */
export async function query<T>(fn: (tx: Tx, ctx: SessionContext) => Promise<T>): Promise<T> {
  const ctx = await requireSession();
  const db = await getDb();
  return withTenant(db, { companyId: ctx.companyId, userId: ctx.userId }, (tx) => fn(tx, ctx));
}

/** System context for timers and webhooks (no signed-in user). */
export async function runAsSystem<T>(companyId: string, requestId: string, fn: (tx: Tx, ctx: ActionContext) => Promise<T>) {
  const db = await getDb();
  const [company] = await db.select().from(companies).where(and(eq(companies.id, companyId), eq(companies.status, 'active')));
  if (!company) throw new Error('Company not found or not active');
  const ctx: ActionContext = {
    requestId,
    userId: NO_COMPANY,
    email: 'system',
    name: 'SteelConnect360',
    isSuperAdmin: false,
    companyId,
    companyName: company.name,
    companyStage: company.stage,
    timezone: company.timezone,
    membershipId: NO_COMPANY,
    role: 'company_admin',
    title: null,
    effects: new Effects(),
  };
  const scope = { companyId, userId: NO_COMPANY };
  const data = await withTenant(db, scope, (tx) => fn(tx, ctx));
  await ctx.effects.flush(db, scope);
  return data;
}

/** Super Admin's change inside one company: the same rules as the company admin's, and an answer to show. The caller has checked that it is Super Admin. */
export async function runForCompany<T>(companyId: string, fn: (tx: Tx, ctx: ActionContext) => Promise<T>): Promise<ActionResult<T>> {
  const requestId = crypto.randomUUID();
  try {
    return { ok: true, data: await runAsSystem(companyId, requestId, fn) };
  } catch (err) {
    console.error(JSON.stringify({ requestId, error: String(err), stack: (err as Error)?.stack }));
    return { ok: false, error: userMessage(err) };
  }
}
