import { createHmac } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { setMemberPortal, type SessionContext } from '@orbit/core';
import { getDb, runAsSystem } from '@orbit/core/next';
import { companies, companyPortals, crmPlans, customPlans, memberships, users, withTenant, type Tx } from '@orbit/db';
import { captureLead, submitEnquiry, verifyWebhook, whatsappEvent } from './capture';
import { quote } from '../packages';
import { admin, bookings, credits, leads, platform, portals, queue, units, whatsapp } from './index';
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

  it('never sells one unit twice, even when two people book at the same moment', async () => {
    const mk = (n: number) => as('boss', (tx, ctx) => leads.create(tx, ctx, { name: `Race ${n}`, phone: `984711000${n}`, source: 'Phone', ownerId: '', projectId: '', requirement: '', budget: '', email: '' }));
    const buyers = [await mk(1), await mk(2), await mk(3)];
    const unit = await as('boss', async (tx, ctx) => {
      const p = await units.saveProject(tx, ctx, { name: `Tower ${tag}`, location: '', reraNo: '', possession: '', rate: 5000, floorRise: 0, parkingPrice: 0, amenitiesPrice: 0, plan: [{ name: 'Booking', pct: 10 }, { name: 'Handover', pct: 90 }], active: true });
      await units.generateUnits(tx, ctx, { projectId: p.id, tower: 'A', from: 1, to: 1, stack: [{ type: '2BHK', area: 1000, facing: '' }] });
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

  it('keeps companies apart', async () => {
    const [other] = await (await getDb()).insert(companies).values({ name: `Other ${tag}`, slug: `other-${tag}`, status: 'active', timezone: 'Asia/Kolkata', emailDomains: [] }).returning();
    expect(await runAsSystem(other.id, 't', async (tx, ctx) => (await leads.list(tx, ctx)).total)).toBe(0);
  });
});
