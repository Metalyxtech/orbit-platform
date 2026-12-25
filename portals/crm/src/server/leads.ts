import { and, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@orbit/core';
import { crmActivities, crmBookings, crmDiscounts, crmLeads, crmProjects, crmRules, crmSettings, crmTasks, crmUnits, type Tx } from '@orbit/db';
import { isBoss, OPEN_STAGES, sourceName, STAGES, unitStatus, type Stage } from '../config';
import { inProjects, leadAccess, myAccess, reaches } from './access';
import { marketOf, actor, isDuplicate, leadScope, lockLead, log, myRole, names, noReach, requireRole, seller, sellers, settings, team, touched, type Person } from './shared';

export const PAGE_SIZE = 50;
const text = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);

export interface LeadFilter { q?: string; stage?: string; source?: string; owner?: string; page?: number }

const cols = {
  id: crmLeads.id, name: crmLeads.name, phone: crmLeads.phone, phoneNorm: crmLeads.phoneNorm, source: crmLeads.source, requirement: crmLeads.requirement, budgetLakh: crmLeads.budgetLakh,
  stage: crmLeads.stage, interest: crmLeads.interest, ownerId: crmLeads.ownerId, firstContactAt: crmLeads.firstContactAt, createdAt: crmLeads.createdAt, project: crmProjects.name, projectId: crmLeads.projectId,
  nextAt: sql<string | null>`(select min(t.due_at) from crm_tasks t where t.lead_id = ${crmLeads.id} and t.done_at is null)`,
};

async function where(tx: Tx, ctx: SessionContext, me: Awaited<ReturnType<typeof myRole>>, f: LeadFilter) {
  const q = f.q?.trim().replace(/[\\%_]/g, '\\$&');
  const digits = f.q?.replace(/\D/g, '') ?? '';
  return and(
    eq(crmLeads.companyId, ctx.companyId),
    await leadScope(tx, ctx, me),
    STAGES.some((s) => s.id === f.stage) ? eq(crmLeads.stage, f.stage as Stage) : undefined,
    f.source ? eq(crmLeads.source, f.source) : undefined,
    f.owner === 'none' ? isNull(crmLeads.ownerId) : z.uuid().safeParse(f.owner).success ? eq(crmLeads.ownerId, f.owner!) : undefined,
    q ? or(ilike(crmLeads.name, `%${q}%`), ilike(crmLeads.requirement, `%${q}%`), ilike(crmProjects.name, `%${q}%`), digits.length >= 3 ? ilike(crmLeads.phoneNorm, `%${digits}%`) : undefined) : undefined,
  );
}

export async function list(tx: Tx, ctx: SessionContext, f: LeadFilter = {}, limit = PAGE_SIZE) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager');
  const page = Math.max(1, Math.floor(f.page ?? 1) || 1);
  const w = await where(tx, ctx, me, f);
  const rows = await tx.select(cols).from(crmLeads).leftJoin(crmProjects, eq(crmProjects.id, crmLeads.projectId)).where(w).orderBy(desc(crmLeads.createdAt), desc(crmLeads.id)).limit(limit).offset((page - 1) * limit);
  const [{ n }] = await tx.select({ n: count() }).from(crmLeads).leftJoin(crmProjects, eq(crmProjects.id, crmLeads.projectId)).where(w);
  const who = await names(tx, rows.map((r) => r.ownerId));
  return { me, total: n, page, rows: rows.map((r) => ({ ...r, owner: (r.ownerId && who.get(r.ownerId)) || null })) };
}
export type LeadRow = Awaited<ReturnType<typeof list>>['rows'][number];

/** The pipeline: each stage's count and its newest 40 leads. */
export async function board(tx: Tx, ctx: SessionContext, f: LeadFilter = {}) {
  const columns = [];
  for (const s of STAGES.filter((x) => x.id !== 'lost')) {
    const r = await list(tx, ctx, { ...f, stage: s.id, page: 1 }, 40);
    columns.push({ id: s.id, label: s.label, total: r.total, rows: r.rows });
  }
  return columns;
}

/** Who gets a new lead: the first matching rule, else the next sales executive in turn. Only people who may open it. */
async function pickOwner(tx: Tx, ctx: SessionContext, source: string, projectId: string | null, everyone?: Person[]) {
  const people = sellers(everyone ?? (await team(tx, ctx))).filter((p) => reaches(p.access, projectId, source));
  const rules = await tx.select().from(crmRules).where(eq(crmRules.companyId, ctx.companyId)).orderBy(crmRules.createdAt);
  const rule = rules.find((r) => (!r.source || r.source === source) && (!r.projectId || r.projectId === projectId) && people.some((p) => p.id === r.ownerId));
  if (rule) return rule.ownerId;
  if (!(await settings(tx, ctx.companyId)).autoAssign) return null;
  const execs = people.filter((p) => p.role === 'exec');
  const turn = execs.length ? execs : people;
  if (!turn.length) return null;
  const [s] = await tx.update(crmSettings).set({ assignCursor: sql`(${crmSettings.assignCursor} + 1) % 1000000` }).where(eq(crmSettings.companyId, ctx.companyId)).returning({ n: crmSettings.assignCursor });
  return turn[s.n % turn.length].id;
}

const leadInput = z.object({
  name: z.string().trim().min(2, 'Enter the buyer’s name').max(120),
  phone: z.string().trim().max(40),
  email: text(200),
  source: z.string().trim().max(60).default('Other'),
  projectId: z.uuid().nullish().or(z.literal('')).transform((v) => v || null),
  requirement: text(1000),
  budget: z.string().trim().max(40).optional(),
  ownerId: z.uuid().nullish().or(z.literal('')).transform((v) => v || null),
});

async function insertLead(tx: Tx, ctx: SessionContext, v: { name: string; phone: string; phoneNorm: string; email: string | null; source: string; projectId: string | null; requirement: string | null; budgetLakh: number | null; ownerId: string | null; stage?: Stage }) {
  const [row] = await tx.insert(crmLeads).values({ ...v, companyId: ctx.companyId }).onConflictDoNothing().returning({ id: crmLeads.id });
  if (row) await log(tx, ctx, row.id, 'system', `Lead added from ${v.source}`);
  return row?.id ?? null;
}
const checkProject = async (tx: Tx, ctx: SessionContext, id: string | null) => {
  if (id && !(await tx.select({ id: crmProjects.id }).from(crmProjects).where(and(eq(crmProjects.companyId, ctx.companyId), eq(crmProjects.id, id), inProjects(await myAccess(tx, ctx), crmProjects.id)))).length) throw new Error('Project not found');
};
/** Nobody saves a lead they could not open afterwards. */
const checkSource = async (tx: Tx, ctx: SessionContext, source: string) => {
  if (!reaches(await myAccess(tx, ctx), null, source)) throw new Error(`You have no access to leads from ${source}. Ask your company admin.`);
};
/** Gives leads to someone (or nobody). Open follow-ups move along, so nothing stays with a person who can no longer see it. */
async function handOver(tx: Tx, ctx: SessionContext, ids: string[], to: { id: string; name: string } | null, why = '') {
  await tx.update(crmLeads).set({ ownerId: to?.id ?? null, updatedAt: new Date() }).where(inArray(crmLeads.id, ids));
  if (to) await tx.update(crmTasks).set({ ownerId: to.id }).where(and(eq(crmTasks.companyId, ctx.companyId), inArray(crmTasks.leadId, ids), isNull(crmTasks.doneAt)));
  await tx.insert(crmActivities).values(ids.map((leadId) => ({ companyId: ctx.companyId, leadId, kind: 'system', text: `${to ? `Given to ${to.name}` : 'Waiting for someone to take it'}${why}`, byId: actor(ctx) })));
}
/** After a lead's project or source changed: whoever has it must still be able to open it, or the next person gets it. */
export async function settleOwners(tx: Tx, ctx: SessionContext, ids: string[]) {
  if (!ids.length) return;
  const people = await team(tx, ctx);
  for (const l of await tx.select({ id: crmLeads.id, ownerId: crmLeads.ownerId, projectId: crmLeads.projectId, source: crmLeads.source }).from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), inArray(crmLeads.id, ids)))) {
    const has = people.find((p) => p.id === l.ownerId);
    if (!has || reaches(has.access, l.projectId, l.source)) continue;
    const next = await pickOwner(tx, ctx, l.source, l.projectId, people);
    await handOver(tx, ctx, [l.id], people.find((p) => p.id === next) ?? null, `: ${has.name} has no access to this project or site`);
  }
}

export async function create(tx: Tx, ctx: SessionContext, raw: z.input<typeof leadInput>) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'exec', 'manager');
  const v = leadInput.parse(raw);
  const M = await marketOf(tx, ctx.companyId);
  const phoneNorm = M.phone(v.phone);
  if (!phoneNorm) throw new Error('Enter a valid mobile number');
  await checkProject(tx, ctx, v.projectId);
  const source = sourceName(v.source);
  await checkSource(tx, ctx, source);
  const ownerId = !isBoss(me) ? ctx.membershipId : v.ownerId ? (await seller(tx, ctx, v.ownerId, v.projectId, source)).id : await pickOwner(tx, ctx, source, v.projectId);
  const id = await insertLead(tx, ctx, { name: v.name, phone: v.phone, phoneNorm, email: v.email, source, projectId: v.projectId, requirement: v.requirement, budgetLakh: M.budget.read(v.budget ?? ''), ownerId });
  if (!id) {
    const same = and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.phoneNorm, phoneNorm));
    const [dup] = await tx.select({ ownerId: crmLeads.ownerId }).from(crmLeads).where(same);
    const [open] = await tx.select({ name: crmLeads.name }).from(crmLeads).where(and(same, await leadScope(tx, ctx, me)));
    const owner = dup?.ownerId ? (await names(tx, [dup.ownerId])).get(dup.ownerId) : null;
    // Someone who may not open that lead learns who has the buyer, not the buyer's details.
    throw new Error(`This number is already in the CRM${open ? ` as ${open.name}` : ''}${owner ? `, with ${owner}` : ''}.`);
  }
  return { id };
}

/** A lead that arrived by itself (form, portal, WhatsApp). A known number becomes a repeat enquiry on the same lead. */
export async function capture(tx: Tx, ctx: SessionContext, v: { name: string; phone: string; email?: string; source: string; project?: string; requirement?: string; budget?: string; projectId?: string | null; ownerId?: string | null }) {
  const M = await marketOf(tx, ctx.companyId);
  const phoneNorm = M.phone(v.phone);
  if (!phoneNorm) return null;
  const source = sourceName(v.source);
  const [project] = v.projectId
    ? [{ id: v.projectId }]
    : v.project
    ? await tx.select({ id: crmProjects.id }).from(crmProjects).where(and(eq(crmProjects.companyId, ctx.companyId), sql`lower(${crmProjects.name}) = lower(${v.project.trim()})`))
    : [];
  const requirement = [v.requirement, v.project && !project ? `Asked about: ${v.project}` : ''].filter(Boolean).join('. ').slice(0, 1000) || null;
  const find = async () => (await tx.select().from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.phoneNorm, phoneNorm))).for('update'))[0];
  let known = await find();
  if (!known) {
    const people = await team(tx, ctx);
    const wanted = people.find((p) => p.id === v.ownerId && reaches(p.access, project?.id ?? null, source));
    const ownerId = wanted?.id ?? (await pickOwner(tx, ctx, source, project?.id ?? null, people));
    const id = await insertLead(tx, ctx, { name: (v.name.trim() || `Buyer ${phoneNorm.slice(-4)}`).slice(0, 120), phone: v.phone.trim().slice(0, 40), phoneNorm, email: v.email?.trim().slice(0, 200) || null, source, projectId: project?.id ?? null, requirement, budgetLakh: M.budget.read(v.budget ?? ''), ownerId });
    if (id) return { id, repeat: false };
    known = await find(); // Two copies of the same enquiry arrived together.
  }
  await log(tx, ctx, known.id, 'system', `Enquired again from ${source}${requirement ? `: ${requirement}` : ''}`);
  await tx.update(crmLeads).set({ updatedAt: new Date(), ...(known.stage === 'lost' ? { stage: 'new' as const, lostReason: null, firstContactAt: null } : {}) }).where(eq(crmLeads.id, known.id));
  return { id: known.id, repeat: true };
}

export async function update(tx: Tx, ctx: SessionContext, raw: z.input<typeof leadInput> & { id: string; interest: string }) {
  const me = await myRole(tx, ctx);
  const lead = await lockLead(tx, ctx, me, z.uuid().parse(raw.id));
  const v = leadInput.parse(raw);
  const M = await marketOf(tx, ctx.companyId);
  const phoneNorm = M.phone(v.phone);
  if (!phoneNorm) throw new Error('Enter a valid mobile number');
  // The project it already has may stay, whoever edits it.
  if (v.projectId !== lead.projectId) await checkProject(tx, ctx, v.projectId);
  const source = sourceName(v.source);
  if (source !== lead.source) await checkSource(tx, ctx, source);
  try {
    await tx.transaction((sp) =>
      sp
        .update(crmLeads)
        .set({ name: v.name, phone: v.phone, phoneNorm, email: v.email, source, projectId: v.projectId, requirement: v.requirement, budgetLakh: M.budget.read(v.budget ?? ''), interest: z.enum(['hot', 'warm', 'cold']).parse(raw.interest), updatedAt: new Date() })
        .where(eq(crmLeads.id, lead.id)),
    );
  } catch (err) {
    if (isDuplicate(err)) throw new Error('Another lead already has this number');
    throw err;
  }
  if (v.projectId !== lead.projectId || source !== lead.source) await settleOwners(tx, ctx, [lead.id]);
  if (phoneNorm !== lead.phoneNorm) await log(tx, ctx, lead.id, 'system', `Phone changed from ${lead.phone} to ${v.phone}`);
  return { ok: true as const };
}

export async function setStage(tx: Tx, ctx: SessionContext, raw: { id: string; stage: string; reason?: string }) {
  const me = await myRole(tx, ctx);
  const lead = await lockLead(tx, ctx, me, z.uuid().parse(raw.id));
  const stage = z.enum(['new', 'contacted', 'visit', 'negotiation', 'booked', 'lost']).parse(raw.stage);
  if (stage === lead.stage) return { ok: true as const };
  if (stage === 'booked') throw new Error('A lead becomes Booked when a manager books a unit for it (Units)');
  if (lead.stage === 'booked') throw new Error('This buyer has a booking. Cancel the booking first.');
  const reason = raw.reason?.trim().slice(0, 200);
  if (stage === 'lost') {
    if (!reason) throw new Error('Choose why the lead was lost');
    // A lost buyer keeps no unit off the market.
    await tx.update(crmUnits).set({ status: 'available', leadId: null, heldBy: null, holdUntil: null }).where(and(eq(crmUnits.leadId, lead.id), eq(crmUnits.status, 'held')));
  }
  await tx.update(crmLeads).set({ stage, lostReason: stage === 'lost' ? reason : null, updatedAt: new Date(), ...(lead.firstContactAt || stage === 'new' ? {} : { firstContactAt: new Date() }) }).where(eq(crmLeads.id, lead.id));
  await log(tx, ctx, lead.id, 'stage', `${STAGES.find((s) => s.id === lead.stage)!.label} to ${STAGES.find((s) => s.id === stage)!.label}${stage === 'lost' ? `: ${reason}` : ''}`);
  return { ok: true as const };
}

export async function assign(tx: Tx, ctx: SessionContext, raw: { ids: string[]; ownerId: string }) {
  const me = await myRole(tx, ctx);
  requireRole(me, 'manager');
  const ids = z.array(z.uuid()).min(1, 'Select at least one lead').max(500).parse(raw.ids);
  const p = await seller(tx, ctx, z.uuid().parse(raw.ownerId));
  const rows = await tx.select({ id: crmLeads.id, projectId: crmLeads.projectId, source: crmLeads.source }).from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), inArray(crmLeads.id, ids), await leadScope(tx, ctx, me))).for('update');
  if (!rows.length) throw new Error('No leads found');
  if (rows.some((r) => !reaches(p.access, r.projectId, r.source))) throw new Error(rows.length === 1 ? noReach(p.name) : `${p.name} has no access to the project or property site of some of these leads. Choose someone else, or change their access in People and portals.`);
  await handOver(tx, ctx, rows.map((r) => r.id), p);
  return { n: rows.length };
}

export async function addNote(tx: Tx, ctx: SessionContext, raw: { id: string; kind: string; text: string }) {
  const lead = await lockLead(tx, ctx, await myRole(tx, ctx), z.uuid().parse(raw.id));
  const kind = z.enum(['note', 'call']).parse(raw.kind);
  await log(tx, ctx, lead.id, kind, z.string().trim().min(1, 'Write something first').max(2000).parse(raw.text));
  if (kind === 'call') await touched(tx, lead);
  return { ok: true as const };
}

/** Leads from a spreadsheet. Numbers already in the CRM are skipped, never overwritten. */
export async function importRows(tx: Tx, ctx: SessionContext, raw: { rows: Record<string, string>[]; ownerId?: string | null }) {
  requireRole(await myRole(tx, ctx), 'manager');
  const rows = z.array(z.object({ name: z.string(), phone: z.string(), email: z.string(), source: z.string(), project: z.string(), requirement: z.string(), budget: z.string() })).min(1, 'The file has no rows').max(2000, 'Import up to 2,000 leads at a time').parse(raw.rows);
  const people = sellers(await team(tx, ctx));
  const fixed = raw.ownerId ? await seller(tx, ctx, raw.ownerId) : null;
  const mine = await myAccess(tx, ctx);
  const execs = people.filter((p) => p.role === 'exec');
  const turn = execs.length ? execs : people;
  const projects = new Map((await tx.select({ id: crmProjects.id, name: crmProjects.name }).from(crmProjects).where(and(eq(crmProjects.companyId, ctx.companyId), inProjects(mine, crmProjects.id)))).map((p) => [p.name.toLowerCase(), p.id]));
  const M = await marketOf(tx, ctx.companyId);
  const seen = new Set<string>();
  let invalid = 0;
  const values = rows.flatMap((r) => {
    const phoneNorm = M.phone(r.phone);
    if (!phoneNorm || seen.has(phoneNorm)) {
      if (!phoneNorm) invalid++;
      return [];
    }
    seen.add(phoneNorm);
    const projectId = projects.get(r.project.trim().toLowerCase()) ?? null;
    const requirement = [r.requirement, r.project && !projectId ? `Asked about: ${r.project}` : ''].filter(Boolean).join('. ').slice(0, 1000) || null;
    const source = sourceName(r.source);
    if (!reaches(mine, null, source)) throw new Error(`You have no access to leads from ${source}. Remove them from the file, or ask your company admin.`);
    if (fixed && !reaches(fixed.access, projectId, source)) throw new Error(`${fixed.name} has no access to ${projectId ? r.project.trim() : source}. Share the leads out instead, or change their access in People and portals.`);
    const able = turn.filter((p) => reaches(p.access, projectId, source));
    return [{ companyId: ctx.companyId, name: (r.name || `Buyer ${phoneNorm.slice(-4)}`).slice(0, 120), phone: r.phone.slice(0, 40), phoneNorm, email: r.email.slice(0, 200) || null, source, projectId, requirement, budgetLakh: M.budget.read(r.budget), ownerId: fixed?.id ?? (able.length ? able[seen.size % able.length].id : null) }];
  });
  let added = 0;
  for (let i = 0; i < values.length; i += 500) {
    const got = await tx.insert(crmLeads).values(values.slice(i, i + 500)).onConflictDoNothing().returning({ id: crmLeads.id });
    added += got.length;
    if (got.length) await tx.insert(crmActivities).values(got.map((g) => ({ companyId: ctx.companyId, leadId: g.id, kind: 'system', text: 'Imported from a file', byId: actor(ctx) })));
  }
  return { added, invalid, known: rows.length - invalid - added };
}

/** Everything about one buyer. */
export async function detail(tx: Tx, ctx: SessionContext, id: string) {
  const me = await myRole(tx, ctx);
  if (!z.uuid().safeParse(id).success || (me !== 'exec' && !isBoss(me))) return null;
  const [lead] = await tx.select().from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.id, id), await leadScope(tx, ctx, me)));
  if (!lead) return null;
  const acts = await tx.select().from(crmActivities).where(eq(crmActivities.leadId, id)).orderBy(desc(crmActivities.at)).limit(100);
  const tasks = await tx.select().from(crmTasks).where(eq(crmTasks.leadId, id)).orderBy(crmTasks.dueAt);
  const sees = inProjects(await myAccess(tx, ctx), crmUnits.projectId);
  const units = await tx.select({ id: crmUnits.id, unitNo: crmUnits.unitNo, type: crmUnits.type, status: crmUnits.status, holdUntil: crmUnits.holdUntil, project: crmProjects.name, projectId: crmUnits.projectId }).from(crmUnits).innerJoin(crmProjects, eq(crmProjects.id, crmUnits.projectId)).where(and(eq(crmUnits.leadId, id), sees));
  const bookings = await tx.select({ id: crmBookings.id, number: crmBookings.number, status: crmBookings.status, unitNo: crmUnits.unitNo }).from(crmBookings).innerJoin(crmUnits, eq(crmUnits.id, crmBookings.unitId)).where(and(eq(crmBookings.leadId, id), sees)).orderBy(desc(crmBookings.bookedAt));
  const discounts = await tx.select({ id: crmDiscounts.id, pct: crmDiscounts.pct, status: crmDiscounts.status, unitNo: crmUnits.unitNo }).from(crmDiscounts).innerJoin(crmUnits, eq(crmUnits.id, crmDiscounts.unitId)).where(and(eq(crmDiscounts.leadId, id), sees)).orderBy(desc(crmDiscounts.createdAt));
  const who = await names(tx, [lead.ownerId, ...acts.map((a) => a.byId)]);
  const [project] = lead.projectId ? await tx.select({ name: crmProjects.name }).from(crmProjects).where(eq(crmProjects.id, lead.projectId)) : [];
  return {
    me, lead: { ...lead, owner: (lead.ownerId && who.get(lead.ownerId)) || null, project: project?.name ?? null },
    activities: acts.map((a) => ({ id: a.id, kind: a.kind, text: a.text, at: a.at, by: a.byId ? (who.get(a.byId) ?? 'Former member') : 'Automatic' })),
    tasks, bookings, discounts, units: units.filter((u) => unitStatus(u) === 'held'),
  };
}
export type LeadDetail = NonNullable<Awaited<ReturnType<typeof detail>>>;

/** Buyers to choose from when holding or booking a unit. */
export async function pickList(tx: Tx, ctx: SessionContext) {
  const me = await myRole(tx, ctx);
  if (me !== 'exec' && !isBoss(me)) return [];
  return tx.select({ id: crmLeads.id, name: crmLeads.name, phone: crmLeads.phone, requirement: crmLeads.requirement }).from(crmLeads).where(and(eq(crmLeads.companyId, ctx.companyId), await leadScope(tx, ctx, me), inArray(crmLeads.stage, OPEN_STAGES))).orderBy(desc(crmLeads.updatedAt)).limit(500);
}

/** Leads given to this person that they have not contacted yet, newest first. */
export const newLeads = async (tx: Tx, ctx: SessionContext) =>
  tx.select({ id: crmLeads.id, name: crmLeads.name, source: crmLeads.source, requirement: crmLeads.requirement }).from(crmLeads)
    .where(and(eq(crmLeads.companyId, ctx.companyId), eq(crmLeads.ownerId, ctx.membershipId), leadAccess(await myAccess(tx, ctx)), eq(crmLeads.stage, 'new'), isNull(crmLeads.firstContactAt), eq(crmLeads.isSample, false))).orderBy(desc(crmLeads.createdAt)).limit(20);
