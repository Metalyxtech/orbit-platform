import { createHmac } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { setMemberPortal, type SessionContext } from '@orbit/core';
import { getDb, runAsSystem } from '@orbit/core/next';
import { companies, companyPortals, memberships, users, withTenant, type Tx } from '@orbit/db';
import { captureLead, submitEnquiry, verifyWebhook, whatsappEvent } from './capture';
import { admin, bookings, leads, units, whatsapp } from './index';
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

  it('keeps companies apart', async () => {
    const [other] = await (await getDb()).insert(companies).values({ name: `Other ${tag}`, slug: `other-${tag}`, status: 'active', timezone: 'Asia/Kolkata', emailDomains: [] }).returning();
    expect(await runAsSystem(other.id, 't', async (tx, ctx) => (await leads.list(tx, ctx)).total)).toBe(0);
  });
});
