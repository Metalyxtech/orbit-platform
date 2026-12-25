import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { activateRequestedPortals, requestMemberPortals, type ActionContext } from '@orbit/core';
import { getDb, runForCompany } from '@orbit/core/next';
import { projectScope } from '@orbit/core/teams';
import { auditLog, companies, companyPortals, crmProjects, memberships, projects, users, withTenant, type Tx } from '@orbit/db';
import { access as crm } from '@orbit/portal-crm/server';
import { personAccess, peopleWithAccess, saveManyAccess, savePersonAccess } from './access';

// Local only: CRM_TEST_DB=1 with the app's database settings.
describe.skipIf(!process.env.CRM_TEST_DB)('Access of each person, on a real database', () => {
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  type Co = { id: string; people: Record<string, ActionContext>; crmProject: string; projects: string[] };
  let a: Co, b: Co;
  const run = async <T>(co: Co, who: string, fn: (tx: Tx, ctx: ActionContext) => Promise<T>) => withTenant(await getDb(), { companyId: co.id, userId: co.people[who].userId }, (tx) => fn(tx, co.people[who]));

  async function company(n: string): Promise<Co> {
    const db = await getDb();
    const [c] = await db.insert(companies).values({ name: `Access ${n} ${tag}`, slug: `access-${n}-${tag}`, status: 'active', timezone: 'Asia/Kolkata', emailDomains: [] }).returning();
    const co: Co = { id: c.id, people: {}, crmProject: '', projects: [] };
    for (const [name, role, status, login] of [['admin', 'company_admin', 'active', 'invited'], ['sam', 'employee', 'active', 'user_'], ['noor', 'employee', 'active', 'invited'], ['gm', 'management', 'active', 'invited'], ['new', 'employee', 'pending', 'invited']] as const) {
      const [u] = await db.insert(users).values({ workosUserId: login === 'user_' ? `user_${n}${tag}${name}` : `invited|${n}${tag}${name}`, email: `${name}-${n}-${tag}@example.com`, name }).returning();
      await withTenant(db, { companyId: c.id, userId: u.id }, async (tx) => {
        const [m] = await tx.insert(memberships).values({ companyId: c.id, userId: u.id, role, status }).returning();
        co.people[name] = { userId: u.id, email: u.email, name, isSuperAdmin: false, companyId: c.id, companyName: c.name, companyStage: c.stage, timezone: c.timezone, membershipId: m.id, role, title: null, requestId: 't' } as unknown as ActionContext;
      });
    }
    await run(co, 'admin', async (tx) => {
      await tx.insert(companyPortals).values([{ companyId: c.id, portal: 'estatedesk', enabled: true }, { companyId: c.id, portal: 'timesheet', enabled: true }]);
      co.crmProject = (await tx.insert(crmProjects).values({ companyId: c.id, name: 'Lakeview', location: '' }).returning())[0].id;
      co.projects = (await tx.insert(projects).values([{ companyId: c.id, code: 'P-1', name: 'Tower' }, { companyId: c.id, code: 'P-2', name: 'Bridge' }]).returning()).map((p) => p.id);
      for (const n of ['sam', 'noor']) await requestMemberPortals(tx, c.id, co.people[n].membershipId, ['timesheet']);
      await activateRequestedPortals(tx, [co.people.sam.membershipId, co.people.noor.membershipId]);
      await requestMemberPortals(tx, c.id, co.people.new.membershipId, ['timesheet', 'estatedesk']);
    });
    return co;
  }
  beforeAll(async () => { a = await company('a'); b = await company('b'); });
  const id = (co: Co, n: string) => co.people[n].membershipId;
  const see = (n: string) => run(a, 'admin', async (tx, ctx) => (await personAccess(tx, ctx, id(a, n)))!);

  it('saves details, portals, role, projects and teams together, and records them', async () => {
    await run(a, 'admin', (tx, ctx) => savePersonAccess(tx, ctx, { membershipId: id(a, 'sam'), details: { title: 'Sales lead', role: 'supervisor' }, portals: { estatedesk: { on: true, role: 'manager' }, timesheet: { on: false, role: null } }, crm: { projects: [a.crmProject], sites: null }, teams: { add: [a.projects[0]], remove: [] } }));
    const d = await see('sam');
    expect(d.person).toMatchObject({ role: 'supervisor', title: 'Sales lead', access: { estatedesk: 'on', timesheet: 'off' }, portalRole: { estatedesk: 'manager' } });
    expect(d.choices.crm?.people[id(a, 'sam')]).toEqual({ projects: [a.crmProject], sites: null });
    expect(d.choices.teams?.find((t) => t.key === a.projects[0])?.members).toEqual([id(a, 'sam')]);
    // The project now has a team, so others no longer see it.
    expect((await run(a, 'noor', projectScope)).sees(a.projects[0])).toBe(false);
    expect((await run(a, 'sam', projectScope)).sees(a.projects[0])).toBe(true);
    const log = await run(a, 'admin', (tx) => tx.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.entityId, id(a, 'sam'))));
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(['membership.update', 'member_portal.grant', 'member_portal.role', 'membership.access']));
    // Taking the last person off would open the project to everyone.
    await expect(run(a, 'admin', (tx, ctx) => savePersonAccess(tx, ctx, { membershipId: id(a, 'sam'), teams: { add: [], remove: [a.projects[0]] } }))).rejects.toThrow('Nobody would be left');
  });

  it('saves nothing at all when one part is refused', async () => {
    await expect(run(a, 'admin', (tx, ctx) => savePersonAccess(tx, ctx, { membershipId: id(a, 'noor'), details: { title: 'Changed' }, crm: { projects: [b.crmProject], sites: null } }))).rejects.toThrow('deleted');
    expect((await see('noor')).person.title).toBeNull();
  });

  it('lets only company admins do it, and only for their own company', async () => {
    for (const who of ['sam', 'gm']) await expect(run(a, who, (tx, ctx) => savePersonAccess(tx, ctx, { membershipId: id(a, 'noor'), details: { title: 'x' } }))).rejects.toThrow('Only the company admin');
    await expect(run(a, 'admin', (tx, ctx) => savePersonAccess(tx, ctx, { membershipId: id(b, 'sam'), details: { title: 'x' } }))).rejects.toThrow('no longer in the company');
    await expect(run(a, 'admin', (tx, ctx) => saveManyAccess(tx, ctx, { membershipIds: [id(b, 'sam')], portal: { id: 'estatedesk', on: true } }))).rejects.toThrow('Nothing to change');
    expect(await run(a, 'admin', (tx, ctx) => personAccess(tx, ctx, id(b, 'sam')))).toBeNull();
    await expect(run(a, 'admin', (tx, ctx) => savePersonAccess(tx, ctx, { membershipId: id(a, 'admin'), details: { role: 'employee' } }))).rejects.toThrow('your own');
  });

  it('changes a name only until its owner signs in; Super Admin always can', async () => {
    await run(a, 'admin', (tx, ctx) => savePersonAccess(tx, ctx, { membershipId: id(a, 'noor'), details: { name: 'Noor Ali' } }));
    expect((await see('noor')).person.name).toBe('Noor Ali');
    await expect(run(a, 'admin', (tx, ctx) => savePersonAccess(tx, ctx, { membershipId: id(a, 'sam'), details: { name: 'Someone' } }))).rejects.toThrow('only they can change');
    expect(await runForCompany(a.id, (tx, ctx) => savePersonAccess(tx, ctx, { membershipId: id(a, 'sam'), details: { name: 'Sam Roy' }, teams: { add: [a.projects[1]], remove: [] } }))).toEqual({ ok: true, data: { outside: 0 } });
    expect((await see('sam')).person.name).toBe('Sam Roy');
    const [log] = await run(a, 'admin', (tx) => tx.select({ actorId: auditLog.actorId }).from(auditLog).where(eq(auditLog.action, 'membership.rename')).orderBy(auditLog.at).limit(1).offset(1));
    expect(log.actorId).toBeNull(); // Shown as SteelConnect360.
  });

  it('gives several people the same access and leaves admins and management out', async () => {
    const res = await run(a, 'admin', (tx, ctx) => saveManyAccess(tx, ctx, { membershipIds: ['sam', 'noor', 'gm', 'admin'].map((n) => id(a, n)), portal: { id: 'estatedesk', on: true, role: 'exec' }, crm: { projects: [a.crmProject] } }));
    expect(res).toMatchObject({ changed: 2, skipped: 2 });
    const { data, choices } = await run(a, 'admin', peopleWithAccess);
    for (const n of ['sam', 'noor']) {
      expect(data.people.find((p) => p.membershipId === id(a, n))).toMatchObject({ access: { estatedesk: 'on' }, portalRole: { estatedesk: 'exec' } });
      expect(choices.crm?.people[id(a, n)].projects).toEqual([a.crmProject]);
    }
    expect(choices.crm?.people[id(a, 'gm')]).toBeUndefined();
  });

  it('lets a waiting person in with exactly the portals on the page', async () => {
    await run(a, 'admin', (tx, ctx) => savePersonAccess(tx, ctx, { membershipId: id(a, 'new'), details: { status: 'active' }, portals: { timesheet: { on: true, role: null }, estatedesk: { on: false, role: null } } }));
    expect((await see('new')).person).toMatchObject({ status: 'active', access: { timesheet: 'on', estatedesk: 'off' } });
  });

  it('never shows one company the limits of another', async () => {
    expect((await run(b, 'admin', (tx) => crm.page(tx, b.id, [id(a, 'sam')]))).people).toEqual({});
  });
});
