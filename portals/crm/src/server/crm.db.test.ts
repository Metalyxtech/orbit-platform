import { createHmac } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { setMemberPortal, writePortalRole, type SessionContext } from '@orbit/core';
import { getDb, runAsSystem } from '@orbit/core/next';
import { companies, companyBilling, companyPortals, crmPlans, customPlans, memberships, users, withTenant, type Tx } from '@orbit/db';
import { captureLead, submitEnquiry, verifyWebhook, whatsappEvent } from './capture';
import { quote } from '../packages';
import { access, admin, bookings, credits, dashboard, leads, platform, portals, queue, units, whatsapp } from './index';
import { settings } from './shared';

// Runs against a real, migrated Postgres (local only): CRM_TEST_DB=1 with the app's database settings.
describe.skipIf(!process.env.CRM_TEST_DB)('CRM on a real database', () => {
  const tag = Date.now().toString(36);
  let companyId = '';
  let key = '';
  const people: Record<string, SessionContext> = {};
  const as = async <T>(who: string, fn: (tx: Tx, ctx: SessionContext) => Promise<T>) => withTenant(await getDb(), { companyId, userId: people[who].userId }, (tx) => fn(tx, people[who]));

  beforeAll(async () => {
    const db = await getDb();
    const [c] = await db.insert(companies).values({ name: `CRM test ${tag}`, slug: `crm-test-${tag}`, status: 'active', timezone: 'Asia/Kolkata', emailDomains: [] }).returning();
    companyId = c.id;
    for (const [name, role] of [['boss', 'company_admin'], ['asha', 'employee'], ['ravi', 'employee']] as const) {
      const [u] = await db.insert(users).values({ workosUserId: `t|${tag}|${name}`, email: `${name}-${tag}@example.com`, name }).returning();
      await withTenant(db, { companyId, userId: u.id }, async (tx) => {
        const [m] = await tx.insert(memberships).values({ companyId, userId: u.id, role, title: name, status: 'active' }).returning();
        people[name] = { userId: u.id, email: u.email, name, isSuperAdmin: false, companyId, companyName: c.name, companyStage: c.stage, timezone: c.timezone, membershipId: m.id, role, title: name } as SessionContext;
        if (name === 'boss') await tx.insert(companyPortals).values({ companyId, portal: 'estatedesk', enabled: true });
        else await setMemberPortal(tx, companyId, m.id, 'estatedesk', 'active');
      });
    }
    key = await as('boss', async (tx) => (await settings(tx, companyId)).leadSecret);
  });

  it('takes a lead with the right key only, once per phone number', async () => {
    const body = { name: 'Buyer One', phone: '98470 21436' };
    expect((await captureLead(companyId, 'wrong', body, null)).status).toBe(404);
    expect((await captureLead(crypto.randomUUID(), key, body, null)).status).toBe(404);
    const a = await captureLead(companyId, key, body, 'Website');
    const b = await captureLead(companyId, key, { ...body, phone: '+919847021436' }, '99acres');
    expect(a.body).toMatchObject({ ok: true, repeat: false });
    expect(b.body).toMatchObject({ ok: true, repeat: true, lead: (a.body as { lead: string }).lead });
    expect((await captureLead(companyId, key, { name: 'No phone' }, null)).status).toBe(422);
    expect(await submitEnquiry(companyId, '1.1.1.1', { name: 'Walk In', phone: '9847000001' })).toEqual({ ok: true });
  });

  it('shows a sales executive only their own leads', async () => {
    const { id } = await as('boss', (tx, ctx) => leads.create(tx, ctx, { name: 'For Asha', phone: '9847000002', source: 'Phone', ownerId: people.asha.membershipId, projectId: '', requirement: '', budget: '', email: '' }));
    expect(await as('asha', (tx, ctx) => leads.detail(tx, ctx, id))).toBeTruthy();
    expect(await as('ravi', (tx, ctx) => leads.detail(tx, ctx, id))).toBeNull();
    await expect(as('ravi', (tx, ctx) => leads.setStage(tx, ctx, { id, stage: 'contacted' }))).rejects.toThrow();
    await expect(as('ravi', (tx, ctx) => admin.rotateSecret(tx, ctx))).rejects.toThrow();
  });

  it('sets up a project: two flat types on one floor, prices for many units, and sold units left alone', async () => {
    const two = { type: '2BHK', area: 1000 }, three = { type: '3BHK', area: 1500 };
    const id = await as('boss', async (tx, ctx) => {
      const p = await units.saveProject(tx, ctx, { name: `Setup ${tag}`, rate: 5000, floorRise: 50, parkingPrice: 0, amenitiesPrice: 0, active: true });
      const tower = { projectId: p.id, tower: 'A', frontFacing: 'East', backFacing: 'West', floors: [{ from: 1, to: 2, front: [two, two], back: [three] }] };
      expect(await units.addTower(tx, ctx, tower)).toEqual({ added: 6, kept: 0 });
      expect(await units.addTower(tx, ctx, tower)).toEqual({ added: 0, kept: 6 });
      return p.id;
    });
    const read = async () => new Map((await as('boss', (tx, ctx) => units.setup(tx, ctx, id)))!.units.map((u) => [u.unitNo, u]));
    let u = await read();
    const ids = (...no: string[]) => no.map((n) => u.get(n)!.id);
    expect([u.get('A-0103')!.type, u.get('A-0103')!.facing, u.get('A-0203')!.list]).toEqual(['3BHK', 'West', 1500 * 5050]);
    const change = (v: Omit<Parameters<typeof units.changeUnits>[2], 'projectId'>) => as('boss', (tx, ctx) => units.changeUnits(tx, ctx, { projectId: id, ...v }));
    await change({ ids: ids('A-0103', 'A-0203'), price: { how: 'rate', value: 6000 } });
    await change({ ids: ids('A-0101', 'A-0201'), price: { how: 'percent', value: 10 } });
    await change({ ids: ids('A-0102'), price: { how: 'amount', value: -100000 } });
    u = await read();
    expect(['A-0103', 'A-0203', 'A-0101', 'A-0201', 'A-0102'].map((n) => u.get(n)!.list)).toEqual([9000000, 9075000, 5500000, 5555000, 4900000]);
    await change({ ids: ids('A-0101'), price: { how: 'project' } });
    expect((await read()).get('A-0101')!.list).toBe(5000000);
    await expect(change({ ids: ids('A-0101', 'A-0102'), price: { how: 'amount', value: -4950000 } })).rejects.toThrow(/valid price/);
    expect((await read()).get('A-0101')!.list).toBe(5000000);

    const lead = await as('boss', (tx, ctx) => leads.create(tx, ctx, { name: 'Setup buyer', phone: '9847119001', source: 'Phone', ownerId: '', projectId: '', requirement: '', budget: '', email: '' }));
    await as('boss', (tx, ctx) => bookings.book(tx, ctx, { unitId: u.get('A-0101')!.id, leadId: lead.id, parking: 0, discountPct: 0 }));
    expect(await change({ ids: [...u.values()].map((x) => x.id), sale: 'closed', type: '4BHK' })).toEqual({ changed: 5, skipped: 1 });
    u = await read();
    expect([u.get('A-0101')!.status, u.get('A-0101')!.type, u.get('A-0102')!.status, u.get('A-0102')!.type]).toEqual(['booked', '2BHK', 'blocked', '4BHK']);
    expect(await as('boss', (tx, ctx) => units.removeUnits(tx, ctx, { projectId: id, ids: ids('A-0101', 'A-0102') }))).toEqual({ removed: 1, kept: 1 });
    await expect(as('boss', (tx, ctx) => units.removeUnits(tx, ctx, { projectId: id, ids: ids('A-0101') }))).rejects.toThrow(/stay/);
    for (const who of ['asha', 'ravi'] as const) {
      await expect(as(who, (tx, ctx) => units.setup(tx, ctx, id))).rejects.toThrow();
      await expect(as(who, (tx, ctx) => units.changeUnits(tx, ctx, { projectId: id, ids: ids('A-0201'), price: { how: 'fixed', value: 1 } }))).rejects.toThrow();
      await expect(as(who, (tx, ctx) => units.removeUnits(tx, ctx, { projectId: id, ids: ids('A-0201') }))).rejects.toThrow();
    }
  });

  it('never sells one unit twice, even when two people book at the same moment', async () => {
    const mk = (n: number) => as('boss', (tx, ctx) => leads.create(tx, ctx, { name: `Race ${n}`, phone: `984711000${n}`, source: 'Phone', ownerId: '', projectId: '', requirement: '', budget: '', email: '' }));
    const buyers = [await mk(1), await mk(2), await mk(3)];
    const unit = await as('boss', async (tx, ctx) => {
      const p = await units.saveProject(tx, ctx, { name: `Tower ${tag}`, location: '', reraNo: '', possession: '', rate: 5000, floorRise: 0, parkingPrice: 0, amenitiesPrice: 0, plan: [{ name: 'Booking', pct: 10 }, { name: 'Handover', pct: 90 }], active: true });
      await units.addTower(tx, ctx, { projectId: p.id, tower: 'A', floors: [{ from: 1, to: 1, front: [{ type: '2BHK', area: 1000 }], back: [] }] });
      return (await units.board(tx, ctx, p.id)).units[0];
    });
    await expect(as('asha', (tx, ctx) => bookings.book(tx, ctx, { unitId: unit.id, leadId: buyers[0].id, parking: 0, discountPct: 0 }))).rejects.toThrow();
    const got = await Promise.allSettled(buyers.map((b) => as('boss', (tx, ctx) => bookings.book(tx, ctx, { unitId: unit.id, leadId: b.id, parking: 0, discountPct: 0 }))));
    expect(got.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const id = (got.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }>).value.id;
    const d = (await as('boss', (tx, ctx) => bookings.detail(tx, ctx, id)))!;
    expect(d.booking.stages.reduce((n, s) => n + s.amount, 0)).toBe(d.booking.agreementValue + d.booking.gst);
    const first = d.booking.stages[0];
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    expect(first.invoiceNo).toBeTruthy();
    const pay = (amount: number) => as('boss', (tx, ctx) => bookings.receive(tx, ctx, { milestoneId: first.id, amount, mode: 'UPI', reference: '', receivedOn: today }));
    await expect(pay(first.amount + 1)).rejects.toThrow(/left/);
    // Two people saving the same full payment at once: only one is kept.
    expect((await Promise.allSettled([pay(first.amount), pay(first.amount)])).filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('believes WhatsApp events only when Meta signed them', async () => {
    const secret = 'a'.repeat(32);
    await as('boss', (tx, ctx) => whatsapp.connect(tx, ctx, { phoneId: `${Date.now()}`, token: 'EAA'.padEnd(40, 'x'), appSecret: secret }));
    const phoneId = await as('boss', async (tx, ctx) => (await admin.connectPage(tx, ctx)).waPhoneId);
    const token = whatsapp.verifyToken(key);
    expect((await verifyWebhook(companyId, 'subscribe', 'nope', '42')).status).toBe(404);
    expect(await verifyWebhook(companyId, 'subscribe', token, '42')).toEqual({ status: 200, body: '42' });
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneId }, contacts: [{ wa_id: '919847055555', profile: { name: 'Chat Buyer' } }], messages: [{ id: `wamid.${tag}`, from: '919847055555', timestamp: `${Math.floor(Date.now() / 1000)}`, type: 'text', text: { body: 'Is 2BHK available?' } }] } }] }] });
    const sign = (s: string) => `sha256=${createHmac('sha256', s).update(raw).digest('hex')}`;
    expect((await whatsappEvent(companyId, raw, sign('b'.repeat(32)))).status).toBe(401);
    expect((await whatsappEvent(companyId, raw, null)).status).toBe(401);
    // Meta repeats deliveries: the same message is kept once.
    for (let i = 0; i < 2; i++) expect((await whatsappEvent(companyId, raw, sign(secret))).status).toBe(200);
    const box = await as('boss', async (tx, ctx) => { const i = await whatsapp.inbox(tx, ctx); return whatsapp.inbox(tx, ctx, i.chats[0].id); });
    expect(box.messages.map((m) => m.body)).toEqual(['Is 2BHK available?']);
  });

  it('counts the free WhatsApp messages by what Meta bills, and stops at the plan', async () => {
    const boss = <T,>(fn: (tx: Tx, ctx: SessionContext) => Promise<T>) => as('boss', fn);
    const system = platform.platformCtx({ id: companyId, name: 'x', timezone: 'Asia/Kolkata' });
    const use = async () => (await boss((tx) => credits.creditUse(tx, companyId)))!;
    const mk = async (phone: string) => (await boss((tx, ctx) => leads.create(tx, ctx, { name: 'Wa Buyer', phone, source: 'Phone', ownerId: '', projectId: '', requirement: '', budget: '', email: '' }))).id;
    const leadId = await mk('9847111222');
    const { id: templateId } = await boss(async (tx, ctx) => { const t = (await whatsapp.templates(tx, ctx))[0]; await whatsapp.saveTemplate(tx, ctx, { id: t.id, name: t.name, body: t.body, metaName: 'first_reply' }); return t; });
    const send = (id = leadId) => boss((tx, ctx) => whatsapp.prepare(tx, ctx, { leadId: id, templateId }));

    // The client's own Meta account: Meta bills the client, nothing is counted.
    await send();
    expect(await use()).toMatchObject({ hosted: false, used: 0 });

    const phoneId = `${Date.now()}`;
    const keys = { phoneId, token: 'EAA'.padEnd(40, 'x'), appSecret: 'a'.repeat(32) };
    await boss((tx) => whatsapp.connect(tx, system, keys));
    await expect(boss((tx, ctx) => whatsapp.connect(tx, ctx, keys))).rejects.toThrow('SteelConnect360 runs this number');
    await expect(boss((tx, ctx) => whatsapp.disconnect(tx, ctx))).rejects.toThrow('SteelConnect360 runs this number');
    await boss((tx) => credits.setCredits(tx, companyId, 10));

    const status = (id: string, status: string, pricing?: { billable: boolean; category: string }) => boss((tx, ctx) => whatsapp.receive(tx, ctx, { entry: [{ changes: [{ value: { metadata: { phone_number_id: phoneId }, statuses: [{ id, status, pricing }] } }] }] }));
    const a = await send();
    expect((await use()).used).toBe(8); // unknown template: set aside as marketing
    await expect(send()).rejects.toThrow('Not enough WhatsApp messages left');
    await boss((tx, ctx) => whatsapp.finish(tx, ctx, a.id, { waId: `wamid.a${tag}` }));
    await status(`wamid.a${tag}`, 'delivered', { billable: true, category: 'utility' });
    expect(await use()).toMatchObject({ used: 1, left: 9 });

    // Now known as an update: 1 each. One Meta refuses, and one it cannot deliver, cost nothing.
    const b = await send();
    expect((await use()).used).toBe(2);
    await boss((tx, ctx) => whatsapp.finish(tx, ctx, b.id, { error: 'refused' }));
    expect((await use()).used).toBe(1);
    const c = await send();
    await boss((tx, ctx) => whatsapp.finish(tx, ctx, c.id, { waId: `wamid.c${tag}` }));
    await status(`wamid.c${tag}`, 'failed');
    expect((await use()).used).toBe(1);
    // Meta moved the template to marketing.
    const d = await send();
    await boss((tx, ctx) => whatsapp.finish(tx, ctx, d.id, { waId: `wamid.d${tag}` }));
    await status(`wamid.d${tag}`, 'sent', { billable: true, category: 'marketing' });
    expect((await use()).used).toBe(9);
    await expect(send(await mk('+971501234567'))).rejects.toThrow('Indian numbers');

    // Two people sending the last message at once: one goes.
    await boss((tx) => credits.setCredits(tx, companyId, 17));
    expect((await Promise.allSettled([send(), send()])).filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await use()).left).toBe(0);
    await boss((tx) => credits.setCredits(tx, companyId, null));
    await boss((tx) => whatsapp.disconnect(tx, system));
    expect((await use()).hosted).toBe(false);
  });

  it('connects a property site: test, first lead, project match, plan limit, and its own key', async () => {
    await as('boss', (tx) => tx.insert(crmPlans).values({ companyId, people: 5, sites: 2 }));
    const { yearly: yearlyPrice, monthly: monthlyPrice } = quote(5, 2);
    await as('boss', (tx) => tx.insert(customPlans).values({ companyId, enabled: true, yearlyPrice, monthlyPrice, maxUsers: 5 }));
    await expect(as('asha', (tx, ctx) => portals.add(tx, ctx, { site: '99acres' }))).rejects.toThrow('CRM role');
    const { id } = await as('boss', (tx, ctx) => portals.add(tx, ctx, { site: '99acres' }));
    await expect(as('boss', (tx, ctx) => portals.add(tx, ctx, { site: '99acres' }))).rejects.toThrow('already in your list');
    const other = await as('boss', (tx, ctx) => portals.add(tx, ctx, { site: 'other', name: 'Local Homes' }));
    await expect(as('boss', (tx, ctx) => portals.add(tx, ctx, { site: 'housing' }))).rejects.toThrow('includes 2 property sites');
    const row = async (which = id) => (await as('boss', (tx, ctx) => portals.page(tx, ctx)))!.rows.find((r) => r.id === which)!;
    await as('boss', (tx, ctx) => portals.asked(tx, ctx, { id }));
    await as('boss', (tx, ctx) => portals.setOwner(tx, ctx, { id, ownerId: people.ravi.membershipId }));
    const site = (await row()).secret;

    // Opening the address, and a test, save nothing.
    expect((await captureLead(companyId, site, {}, null)).body).toMatchObject({ ready: true });
    expect((await captureLead(companyId, site, { name: 'Test Lead', phone: '9000000000' }, null)).body).toMatchObject({ test: true });
    expect(await row()).toMatchObject({ state: 'waiting', leads: 0 });
    // A lead without a phone is reported to the admin by its field names, never its contents.
    expect((await captureLead(companyId, site, { name: 'Hidden Person', cell_no: '98' }, null)).status).toBe(422);
    expect((await row()).problem).toMatch(/name, cell_no/);
    expect((await row()).problem).not.toContain('Hidden');

    const phone = `98${String(Date.now()).slice(-8)}`;
    const listing = 'Skyline Lakeview, Kakkanad';
    expect((await captureLead(companyId, site, { lead_name: 'Site Buyer', lead_phone: phone, project_name: listing, source: 'spoofed' }, 'Magicbricks')).body).toMatchObject({ ok: true, repeat: false });
    expect(await row()).toMatchObject({ state: 'connected', leads: 1, problem: null, listings: { [listing]: null } });
    const lead = async () => (await as('boss', (tx, ctx) => leads.list(tx, ctx, { q: phone }))).rows[0];
    expect(await lead()).toMatchObject({ source: '99acres', ownerId: people.ravi.membershipId, projectId: null });
    // The salesperson sees it in their list of things to do.
    expect((await as('ravi', (tx, ctx) => queue.myQueue(tx, ctx))).some((x) => x.title === 'New lead: Site Buyer')).toBe(true);

    const { id: projectId } = (await as('boss', (tx, ctx) => units.projects(tx, ctx)))[0];
    expect(await as('boss', (tx, ctx) => portals.match(tx, ctx, { id, listing, projectId }))).toEqual({ filled: 1 });
    expect((await lead()).projectId).toBe(projectId);
    // Leads that arrive together are all counted, and the match now applies by itself.
    await Promise.all([1, 2, 3].map((n) => captureLead(companyId, site, { name: `Together ${n}`, phone: `97${String(Date.now()).slice(-7)}${n}`, project_name: listing }, null)));
    expect((await row()).leads).toBe(4);
    expect((await captureLead(companyId, site, [{ name: 'A', phone: '9' }, { name: 'List Buyer', phone: `96${String(Date.now()).slice(-8)}`, project_name: listing }], null)).body).toMatchObject({ saved: 1, skipped: 1 });

    // Its key can be changed alone: the old one stops, the other site and the main key go on.
    await as('boss', (tx, ctx) => portals.newKey(tx, ctx, { id }));
    expect((await captureLead(companyId, site, { name: 'Late', phone: '9845012345' }, null)).status).toBe(404);
    expect((await captureLead(companyId, (await row(other.id)).secret, {}, null)).status).toBe(200);
    expect((await captureLead(companyId, key, {}, null)).status).toBe(200);
  });

  it('works in dirhams, UAE taxes and UAE numbers for a UAE company', async () => {
    const db = await getDb();
    const [c] = await db.insert(companies).values({ name: `UAE ${tag}`, slug: `uae-${tag}`, status: 'active', timezone: 'Asia/Dubai', emailDomains: [] }).returning();
    const [u] = await db.insert(users).values({ workosUserId: `t|${tag}|uae`, email: `uae-${tag}@example.com`, name: 'Dubai' }).returning();
    let ctx = { ...people.boss, userId: u.id, companyId: c.id, companyName: c.name, timezone: c.timezone };
    const run = async <T,>(fn: (tx: Tx) => Promise<T>) => withTenant(await getDb(), { companyId: c.id, userId: u.id }, fn);
    await run(async (tx) => {
      const [m] = await tx.insert(memberships).values({ companyId: c.id, userId: u.id, role: 'company_admin', title: 'Owner', status: 'active' }).returning();
      ctx = { ...ctx, membershipId: m.id };
      await tx.insert(companyPortals).values({ companyId: c.id, portal: 'estatedesk', enabled: true });
      await tx.insert(companyBilling).values({ companyId: c.id, currency: 'AED' });
    });
    expect(await run((tx) => settings(tx, c.id))).toMatchObject({ gstPct: 0, stampPct: 4, regPct: 0 });
    await expect(run((tx) => admin.saveSettings(tx, ctx, { gstin: '32ABCDE1234F1Z5' }))).rejects.toThrow('Check the TRN');
    await run((tx) => admin.saveSettings(tx, ctx, { gstin: '100123456700003' }));
    const lead = (phone: string) => run((tx) => leads.create(tx, ctx, { name: 'Dubai Buyer', phone, source: 'Bayut', ownerId: '', projectId: '', requirement: '', budget: '1.5M', email: '' }));
    const { id } = await lead('050 123 4567');
    expect((await run((tx) => leads.detail(tx, ctx, id)))!.lead).toMatchObject({ source: 'Bayut', budgetLakh: 15 });
    await expect(lead('+971 50 123 4567')).rejects.toThrow('already in the CRM');

    await run((tx) => admin.loadSample(tx, ctx));
    expect((await run((tx) => leads.list(tx, ctx))).total).toBeGreaterThan(10);
    const [home] = await run((tx) => units.projects(tx, ctx));
    expect(home).toMatchObject({ name: 'Marina Heights (sample)', rate: 1900 });

    // The plan's free messages: 200, to UAE numbers, a marketing one takes 4.
    await run((tx) => whatsapp.connect(tx, platform.platformCtx(c), { phoneId: `9${Date.now()}`, token: 'EAA'.padEnd(40, 'x'), appSecret: 'a'.repeat(32) }));
    const templateId = await run(async (tx) => { const t = (await whatsapp.templates(tx, ctx))[0]; await whatsapp.saveTemplate(tx, ctx, { id: t.id, name: t.name, body: t.body, metaName: 'first_reply' }); return t.id; });
    await run((tx) => whatsapp.prepare(tx, ctx, { leadId: id, templateId }));
    expect(await run((tx) => credits.creditUse(tx, c.id))).toMatchObject({ limit: 200, used: 4 });
    const india = await lead('98470 21436');
    await expect(run((tx) => whatsapp.prepare(tx, ctx, { leadId: india.id, templateId }))).rejects.toThrow('UAE numbers');
  });

  it('keeps companies apart', async () => {
    const [other] = await (await getDb()).insert(companies).values({ name: `Other ${tag}`, slug: `other-${tag}`, status: 'active', timezone: 'Asia/Kolkata', emailDomains: [] }).returning();
    expect(await runAsSystem(other.id, 't', async (tx, ctx) => (await leads.list(tx, ctx)).total)).toBe(0);
  });

  it('keeps everyone inside the projects and property sites given to them', async () => {
    const mkProject = (name: string) => as('boss', async (tx, ctx) => {
      const p = await units.saveProject(tx, ctx, { name: `${name} ${tag}`, location: '', reraNo: '', possession: '', rate: 5000, floorRise: 0, parkingPrice: 0, amenitiesPrice: 0, plan: [{ name: 'Booking', pct: 100 }], active: true });
      await units.addTower(tx, ctx, { projectId: p.id, tower: 'Z', floors: [{ from: 1, to: 1, front: [{ type: '2BHK', area: 1000 }], back: [] }] });
      const [u] = (await units.board(tx, ctx, p.id)).units;
      return { id: p.id, unit: u.id };
    });
    const [north, south] = [await mkProject('North'), await mkProject('South')];
    const lead = (n: number, projectId: string, owner = 'asha', source = 'Phone') => as('boss', (tx, ctx) => leads.create(tx, ctx, { name: `Access ${n}`, phone: `984733000${n}`, source, ownerId: people[owner].membershipId, projectId, requirement: '', budget: '', email: '' }));
    const inNorth = (await lead(1, north.id)).id;
    const inSouth = (await lead(2, south.id)).id;
    const ofSite = (await lead(3, north.id, 'asha', '99acres')).id;
    await as('boss', async (tx, ctx) => { await portals.add(tx, ctx, { site: '99acres' }).catch(() => null); });
    // Ravi is a manager here: no limit to own leads, so only the given projects hold them back.
    await as('boss', (tx) => writePortalRole(tx, { companyId, membershipId: people.ravi.membershipId, portal: 'estatedesk', role: 'manager' }));
    const book = await as('boss', (tx, ctx) => bookings.book(tx, ctx, { unitId: south.unit, leadId: inSouth, parking: 0, discountPct: 0 }));
    expect(await as('ravi', (tx, ctx) => bookings.detail(tx, ctx, book.id))).toBeTruthy();

    const limit = (who: string, projects: string[] | null, sites: string[] | null) => as('boss', (tx) => access.save(tx, companyId, people[who].membershipId, { projects, sites }));
    await limit('ravi', [north.id], []);
    expect(await as('ravi', (tx, ctx) => leads.detail(tx, ctx, inNorth))).toBeTruthy();
    for (const id of [inSouth, ofSite]) expect(await as('ravi', (tx, ctx) => leads.detail(tx, ctx, id))).toBeNull();
    await expect(as('ravi', (tx, ctx) => leads.addNote(tx, ctx, { id: inSouth, kind: 'note', text: 'x' }))).rejects.toThrow('not in your list');
    await expect(as('ravi', (tx, ctx) => leads.assign(tx, ctx, { ids: [inSouth], ownerId: people.asha.membershipId }))).rejects.toThrow('No leads found');
    const seen = await as('ravi', async (tx, ctx) => ({ rows: (await leads.list(tx, ctx, {}, 1000)).rows.map((r) => r.id), projects: (await units.projects(tx, ctx)).map((p) => p.id), bookings: (await bookings.list(tx, ctx)).rows.map((b) => b.id), stock: [...(await units.stock(tx, ctx)).keys()], overview: await dashboard.overview(tx, ctx) }));
    expect(seen.rows).toContain(inNorth);
    expect(seen.rows).not.toContain(inSouth);
    expect(seen.projects).toEqual([north.id]);
    expect(seen.stock).toEqual([north.id]);
    expect(seen.bookings).not.toContain(book.id);
    expect(seen.overview.units?.total).toBe(1);
    expect(await as('ravi', (tx, ctx) => bookings.detail(tx, ctx, book.id))).toBeNull();
    await expect(as('ravi', (tx, ctx) => bookings.cancel(tx, ctx, { id: book.id, reason: 'not mine' }))).rejects.toThrow('Booking not found');
    await expect(as('ravi', (tx, ctx) => units.hold(tx, ctx, { unitId: south.unit, leadId: inNorth }))).rejects.toThrow('Unit not found');
    await expect(as('ravi', (tx, ctx) => leads.create(tx, ctx, { name: 'Other', phone: '9847330009', source: 'Phone', ownerId: '', projectId: south.id, requirement: '', budget: '', email: '' }))).rejects.toThrow('Project not found');

    // The admin is told about leads left outside, and nobody is given a lead they cannot open.
    expect(await limit('asha', [north.id], null)).toEqual({ outside: 0 }); // The South buyer has booked, so is no longer open.
    await expect(lead(4, south.id)).rejects.toThrow('no access');
    // A lead that moves to another project moves on from someone who cannot open it there.
    await as('boss', (tx, ctx) => leads.update(tx, ctx, { id: inNorth, name: 'Access 1', phone: '9847330001', source: 'Phone', projectId: south.id, requirement: '', budget: '', email: '', interest: 'warm' }));
    expect((await as('boss', (tx, ctx) => leads.detail(tx, ctx, inNorth)))?.lead.ownerId).not.toBe(people.asha.membershipId);
    // Leads that arrive by themselves skip people without access.
    for (let i = 0; i < 3; i++) {
      const got = await captureLead(companyId, key, { name: 'Auto', phone: `984733100${i}`, project: `South ${tag}` }, 'Website');
      const l = await as('boss', (tx, ctx) => leads.detail(tx, ctx, (got.body as { lead: string }).lead));
      expect([people.asha.membershipId, people.ravi.membershipId]).not.toContain(l?.lead.ownerId);
    }
    // Deleting nothing opens nothing: an empty list means no project, not all of them.
    await limit('ravi', [], null);
    expect(await as('ravi', (tx, ctx) => units.projects(tx, ctx))).toEqual([]);
    await limit('ravi', null, null);
    await limit('asha', null, null);
    expect((await as('ravi', (tx, ctx) => units.projects(tx, ctx))).length).toBeGreaterThan(1);
  });
});
