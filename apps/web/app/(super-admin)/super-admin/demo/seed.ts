import { and, count, eq, like } from 'drizzle-orm';
import { Effects, uuidv7, type ActionContext } from '@orbit/core';
import { DEMO_DOMAIN, DEMO_SLUG, demoUserId } from '@orbit/core/next';
import { companies, memberships, users, withTenant, type Db, type Tx } from '@orbit/db';
import { saveBillingSettings } from '@/billing/admin';
import { addPerson } from '@/company-admin/people';
import { INDUSTRY_PORTALS } from '@/industry-portals';
import { createCompany } from '../new-company';

// Demo space: a sandbox company with made-up people in every department, created through the same
// code as a real company (Super Admin > Add company, then Company admin > Add person), so every
// setting, approval flow and portal behaves as it does for a client. Sandbox: no email reaches them.

export const DEMO_NAME = 'SteelConnect Demo Works';

type Person = { name: string; title: string; role: 'employee' | 'supervisor' | 'project_manager' | 'management'; boss?: string; roles?: Record<string, string>; extra?: string[] };

/** Bosses come before their people. Everyone has Timesheet and HR; `roles` adds a portal with that role. */
export const DEMO_PEOPLE: Person[] = [
  { name: 'Arjun Nair', title: 'General manager', role: 'management' },
  { name: 'Kavya Iyer', title: 'Project manager', role: 'project_manager', boss: 'Arjun Nair', roles: { production: 'manager' } },
  // Sales
  { name: 'Rohan Pillai', title: 'Sales manager', role: 'employee', boss: 'Arjun Nair', roles: { sales: 'manager' } },
  { name: 'Meera Joseph', title: 'Sales executive', role: 'employee', boss: 'Rohan Pillai', roles: { sales: 'exec' } },
  { name: 'Nikhil Varma', title: 'Sales executive', role: 'employee', boss: 'Rohan Pillai', roles: { sales: 'exec' } },
  { name: 'Anjali Rao', title: 'Estimator', role: 'employee', boss: 'Rohan Pillai', roles: { sales: 'estimator' } },
  { name: 'Deepa Thomas', title: 'Accounts', role: 'employee', boss: 'Arjun Nair', roles: { sales: 'accounts', procurement: 'accounts' } },
  // Production
  { name: 'Sanjay Kurup', title: 'Production manager', role: 'employee', boss: 'Arjun Nair', roles: { production: 'manager' } },
  { name: 'Farhan Ali', title: 'Production engineer', role: 'employee', boss: 'Sanjay Kurup', roles: { production: 'engineer', procurement: 'requester' } },
  { name: 'Lakshmi Menon', title: 'Production engineer', role: 'employee', boss: 'Sanjay Kurup', roles: { production: 'engineer', procurement: 'requester' } },
  { name: 'Gopal Krishnan', title: 'Production store keeper', role: 'employee', boss: 'Sanjay Kurup', roles: { production: 'store' } },
  { name: 'Ravi Shankar', title: 'Supervisor, fabrication', role: 'supervisor', boss: 'Kavya Iyer', roles: { production: 'supervisor' } },
  { name: 'Bindu Mathew', title: 'Supervisor, rebar', role: 'supervisor', boss: 'Kavya Iyer', roles: { production: 'supervisor' } },
  { name: 'Ajay Das', title: 'Supervisor, painting', role: 'supervisor', boss: 'Kavya Iyer', roles: { production: 'supervisor' } },
  { name: 'Manoj Kumar', title: 'Welder', role: 'employee', boss: 'Ravi Shankar' },
  { name: 'Sunil Babu', title: 'Fitter', role: 'employee', boss: 'Ravi Shankar' },
  { name: 'Abdul Rahman', title: 'Welder', role: 'employee', boss: 'Ravi Shankar' },
  { name: 'Tomy Jacob', title: 'Grinder', role: 'employee', boss: 'Ravi Shankar' },
  { name: 'Vinod Raj', title: 'Bar bender', role: 'employee', boss: 'Bindu Mathew' },
  { name: 'Sajan Paul', title: 'Bar bender', role: 'employee', boss: 'Bindu Mathew' },
  { name: 'Hari Prasad', title: 'Painter', role: 'employee', boss: 'Ajay Das' },
  { name: 'Jibin Thomas', title: 'Blaster', role: 'employee', boss: 'Ajay Das' },
  // Purchase
  { name: 'Neha Kapoor', title: 'Purchase manager', role: 'employee', boss: 'Arjun Nair', roles: { procurement: 'manager' } },
  { name: 'Imran Sheikh', title: 'Buyer', role: 'employee', boss: 'Neha Kapoor', roles: { procurement: 'buyer' } },
  { name: 'Shibu George', title: 'Main store keeper', role: 'employee', boss: 'Neha Kapoor', roles: { procurement: 'store' } },
  // Quality
  { name: 'Asha Varghese', title: 'QC manager', role: 'employee', boss: 'Arjun Nair', roles: { quality: 'manager' } },
  { name: 'Kiran Babu', title: 'QC inspector', role: 'employee', boss: 'Asha Varghese', roles: { quality: 'inspector' } },
  // HR
  { name: 'Sneha Nambiar', title: 'HR manager', role: 'employee', boss: 'Arjun Nair', roles: { hr: 'hr' } },
];
export const DEMO_ADMIN = { name: 'Priya Menon', title: 'Managing director' };

export const demoEmail = (name: string) => `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@${DEMO_DOMAIN}`;

/** The demo company, if it was created. */
export async function findDemoCompany(db: Db) {
  const [c] = await db.select({ id: companies.id, name: companies.name, status: companies.status }).from(companies).where(eq(companies.slug, DEMO_SLUG));
  return c ?? null;
}

/** People in the demo company (accounts on the demo domain). */
export async function demoPeopleCount(db: Db, companyId: string, superUserId: string) {
  return withTenant(db, { companyId, userId: superUserId }, async (tx) => {
    const [r] = await tx
      .select({ n: count() })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.companyId, companyId), like(users.workosUserId, 'demo|%')));
    return r?.n ?? 0;
  });
}

/** Creates the demo company and its people. Refuses when it already exists. */
export async function createDemoSpace(db: Db, superUserId: string) {
  if (await findDemoCompany(db)) throw new Error('The demo space already exists');
  const adminEmail = demoEmail(DEMO_ADMIN.name);
  const id = await createCompany(db, superUserId, {
    name: `${DEMO_NAME} ${Date.now().toString(36).slice(-4)}`,
    industry: 'manufacturing',
    country: 'india',
    timezone: 'Asia/Kolkata',
    stage: 'sandbox',
    adminName: DEMO_ADMIN.name,
    adminEmail,
    adminTitle: DEMO_ADMIN.title,
    portals: INDUSTRY_PORTALS.manufacturing,
    trialDays: 90,
    showPlans: true,
  });
  // Its own fixed slug marks it as the demo space; the name loses the uniqueness suffix.
  await db.update(companies).set({ slug: DEMO_SLUG, name: DEMO_NAME }).where(eq(companies.id, id));
  await db
    .update(users)
    .set({ workosUserId: demoUserId(adminEmail) })
    .where(eq(users.email, adminEmail));

  await withTenant(db, { companyId: id, userId: superUserId }, async (tx) => {
    // Never runs out: ten years of free use, plans hidden.
    await saveBillingSettings(tx, id, { currency: 'INR', showPlans: true, trialDays: 3650 });
    await addDemoPeople(tx, await adminContext(tx, id), DEMO_PEOPLE, new Map());
  });
  await markDemoAccounts(db);
  return { id, people: DEMO_PEOPLE.length + 1 };
}

/** Acting as the demo company's admin (Priya), the way Company admin > Add person runs. */
async function adminContext(tx: Tx, companyId: string): Promise<ActionContext> {
  const adminEmail = demoEmail(DEMO_ADMIN.name);
  const [admin] = await tx
    .select({ m: memberships.id, u: users.id })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.companyId, companyId), eq(users.email, adminEmail)));
  if (!admin) throw new Error(`The demo admin (${DEMO_ADMIN.name}) is missing from the demo company`);
  return {
    requestId: uuidv7(),
    userId: admin.u,
    email: adminEmail,
    name: DEMO_ADMIN.name,
    isSuperAdmin: false,
    companyId,
    companyName: DEMO_NAME,
    companyStage: 'sandbox',
    timezone: 'Asia/Kolkata',
    membershipId: admin.m,
    role: 'company_admin',
    title: DEMO_ADMIN.title,
    effects: new Effects(),
  };
}

/** Adds people in list order (bosses first); `ids` maps names already in the company to their membership. */
async function addDemoPeople(tx: Tx, ctx: ActionContext, list: Person[], ids: Map<string, string>) {
  for (const p of list) {
    const email = demoEmail(p.name);
    const every = p.role === 'management';
    await addPerson(tx, ctx, {
      email,
      name: p.name,
      role: p.role,
      title: p.title,
      portals: every ? INDUSTRY_PORTALS.manufacturing : ['timesheet', 'hr', ...Object.keys(p.roles ?? {})],
      portalRoles: p.roles ?? {},
      supervisorId: p.boss ? ids.get(p.boss) : undefined,
    });
    const [m] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.companyId, ctx.companyId), eq(users.email, email)));
    ids.set(p.name, m.id);
  }
}

/** Demo accounts sign in only through /demo (never WorkOS): mark them. */
async function markDemoAccounts(db: Db) {
  for (const p of DEMO_PEOPLE) {
    const email = demoEmail(p.name);
    await db
      .update(users)
      .set({ workosUserId: demoUserId(email) })
      .where(eq(users.email, email));
  }
}

/** The people in the list who are not in the demo company yet (a demo made before they were added). */
export async function missingDemoPeople(db: Db, companyId: string, superUserId: string) {
  const have = await withTenant(db, { companyId, userId: superUserId }, (tx) =>
    tx
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.companyId, companyId)),
  );
  const emails = new Set(have.map((h) => h.email.toLowerCase()));
  return DEMO_PEOPLE.filter((p) => !emails.has(demoEmail(p.name)));
}

/** Adds everyone missing from an existing demo company, with their portals, roles and boss. */
export async function topUpDemoSpace(db: Db, superUserId: string) {
  const c = await findDemoCompany(db);
  if (!c) throw new Error('There is no demo space yet');
  const missing = await missingDemoPeople(db, c.id, superUserId);
  if (!missing.length) return { added: [] as string[] };
  await withTenant(db, { companyId: c.id, userId: superUserId }, async (tx) => {
    const rows = await tx
      .select({ id: memberships.id, email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.companyId, c.id));
    const byEmail = new Map(rows.map((r) => [r.email.toLowerCase(), r.id]));
    const ids = new Map(DEMO_PEOPLE.filter((p) => byEmail.has(demoEmail(p.name))).map((p) => [p.name, byEmail.get(demoEmail(p.name))!]));
    await addDemoPeople(tx, await adminContext(tx, c.id), missing, ids);
  });
  await markDemoAccounts(db);
  return { added: missing.map((p) => `${p.name} (${p.title})`) };
}

/** Switches the demo space off (nobody can open it) or back on. */
export async function setDemoOpen(db: Db, open: boolean) {
  const c = await findDemoCompany(db);
  if (!c) throw new Error('There is no demo space yet');
  await db
    .update(companies)
    .set({ status: open ? 'active' : 'suspended' })
    .where(eq(companies.id, c.id));
}
