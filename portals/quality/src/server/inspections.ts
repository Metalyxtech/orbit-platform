import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { ActionContext, SessionContext } from '@orbit/core';
import { applyQualityDecision, requestInspection, type QcSource as CoreSource } from '@orbit/core/quality';
import { companyPortals, prodReceipts, qcEvents, qcInspections, type Tx } from '@orbit/db';
import { processThread } from '@orbit/core/holds';
import { resetSteps, signStep, stepOf, turnOf } from '@orbit/core/role-steps';
import { finalApproversOf, QC_STATUS, roleLabel, SOURCE_IDS, SOURCE_NEEDS, type Finding, type QcRole, type QcSource, type QcStatus } from '../config';
import { hasRole, loadConfig, lockInspection, logEvent, myRole, peopleById, requireRole } from './shared';
import { hiddenIds } from './scope';

// Inspections: the QC engineer inspects (checklist, readings, remarks, pass or fail with an NCR)
// and submits the report; the QC manager gives final approval or sends it back. Final approval
// tells the source portal (Purchase or Production) the result.

const reportInput = z.object({
  id: z.uuid(),
  findings: z.array(z.object({ item: z.string().max(300), ok: z.boolean(), note: z.string().trim().max(500).optional() })).min(1, 'Go through the checklist').max(80),
  extra: z.array(z.object({ item: z.string().trim().min(1).max(300), ok: z.boolean(), note: z.string().trim().max(500).optional() })).max(30).default([]),
  remarks: z.string().trim().max(4000).optional(),
  ncr: z.string().trim().max(4000).optional(),
});

/** The QC engineer submits the inspection report to the QC manager. */
export async function submitReport(tx: Tx, ctx: ActionContext, raw: z.input<typeof reportInput>) {
  const v = reportInput.parse(raw);
  requireRole(await myRole(tx, ctx), 'inspector');
  const r = await lockInspection(tx, ctx, v.id);
  if (r.status !== 'pending') throw new Error('This inspection is not waiting for the QC engineer');
  const findings: Finding[] = [...v.findings, ...v.extra];
  const pass = findings.every((f) => f.ok);
  if (!pass && (!v.ncr || v.ncr.length < 5)) throw new Error('Something failed: describe the non-conformance (NCR)');
  await tx
    .update(qcInspections)
    .set({ status: 'submitted', result: pass ? 'pass' : 'fail', findings, remarks: v.remarks || null, ncr: pass ? null : v.ncr!, inspectorId: ctx.membershipId, inspectedAt: new Date(), returnNote: null, updatedAt: new Date() })
    .where(eq(qcInspections.id, r.id));
  await resetSteps(tx, ctx.companyId, FINAL, r.id);
  const first = finalApproversOf(await loadConfig(tx, ctx.companyId))[0];
  if (!first) {
    // No final approval is set (Approval workflows): the QC engineer's report is final.
    await tx.update(qcInspections).set({ status: 'approved', approverId: ctx.membershipId, approvedAt: new Date(), updatedAt: new Date() }).where(eq(qcInspections.id, r.id));
    await logEvent(tx, ctx, r.id, `Inspected: ${pass ? 'PASS' : 'FAIL'}${pass ? '' : ` (NCR: ${v.ncr})`}. Final: no separate approval is set.`, pass ? 'quality.report.pass' : 'quality.report.fail');
    await applyQualityDecision(tx, ctx, { source: r.source as CoreSource, sourceId: r.sourceId, inspectionId: r.id, number: r.number, result: pass ? 'pass' : 'fail', ncr: pass ? null : v.ncr!, remarks: v.remarks || null, approverNote: null });
    return { result: pass ? ('pass' as const) : ('fail' as const), final: true };
  }
  await logEvent(tx, ctx, r.id, `Inspected: ${pass ? 'PASS' : 'FAIL'}${pass ? '' : ` (NCR: ${v.ncr})`}. Sent to the ${roleLabel(first)} for final approval.`, pass ? 'quality.report.pass' : 'quality.report.fail');
  return { result: pass ? ('pass' as const) : ('fail' as const), final: false };
}

/** Final-approval boxes are counted per report (@orbit/core/role-steps). */
const FINAL = 'qc_final';

/** Whose turn it is for final approval of a submitted report. */
export async function finalTurn(tx: Tx, companyId: string, id: string): Promise<QcRole> {
  return (turnOf(finalApproversOf(await loadConfig(tx, companyId)), await stepOf(tx, FINAL, id)) ?? 'manager') as QcRole;
}

/**
 * The final approvers (the QC manager by default) sign in order; the last one approves the report (final: the source portal gets the result) or sends it back
 * to the QC engineer with a note.
 */
export async function decide(tx: Tx, ctx: ActionContext, raw: { id: string; approve: boolean; note?: string }) {
  const v = z.object({ id: z.uuid(), approve: z.boolean(), note: z.string().trim().max(2000).optional() }).parse(raw);
  const r = await lockInspection(tx, ctx, v.id);
  if (r.status !== 'submitted') throw new Error('This report is not waiting for final approval');
  const set = finalApproversOf(await loadConfig(tx, ctx.companyId));
  // Reports already waiting when final approval was switched off stay with the QC manager.
  const approvers = set.length ? set : (['manager'] as const);
  const turn = (turnOf(approvers, await stepOf(tx, FINAL, r.id)) ?? 'manager') as QcRole;
  requireRole(await myRole(tx, ctx), turn);
  if (!v.approve) {
    if (!v.note) throw new Error('Say what the QC engineer should check again');
    await resetSteps(tx, ctx.companyId, FINAL, r.id);
    await tx.update(qcInspections).set({ status: 'pending', returnNote: v.note, updatedAt: new Date() }).where(eq(qcInspections.id, r.id));
    await logEvent(tx, ctx, r.id, `Sent back to the QC engineer: ${v.note}`, 'quality.report.return');
    return { status: 'pending' as const };
  }
  const next = await signStep(tx, ctx, FINAL, r.id, [...approvers]);
  if (next) {
    await logEvent(tx, ctx, r.id, `Approved by the ${roleLabel(turn)}; now with the ${roleLabel(next)} for final approval${v.note ? `. ${v.note}` : ''}`, 'quality.report.approve');
    return { status: 'submitted' as const };
  }
  await tx.update(qcInspections).set({ status: 'approved', approverId: ctx.membershipId, approvedAt: new Date(), approverNote: v.note || null, updatedAt: new Date() }).where(eq(qcInspections.id, r.id));
  await logEvent(tx, ctx, r.id, `Final approval: ${r.result === 'pass' ? 'PASS' : 'FAIL'}${v.note ? `. ${v.note}` : ''}`, 'quality.report.approve');
  await applyQualityDecision(tx, ctx, { source: r.source as CoreSource, sourceId: r.sourceId, inspectionId: r.id, number: r.number, result: r.result as 'pass' | 'fail', ncr: r.ncr, remarks: r.remarks, approverNote: v.note || null });
  return { status: 'approved' as const };
}

export type QcFilter = 'open' | 'pending' | 'submitted' | 'approved' | 'all';

export async function listInspections(tx: Tx, ctx: SessionContext, f: { filter?: QcFilter; source?: QcSource; q?: string; result?: 'pass' | 'fail' } = {}) {
  const conds = [eq(qcInspections.companyId, ctx.companyId)];
  const filter = f.filter ?? 'open';
  if (filter === 'open') conds.push(inArray(qcInspections.status, ['pending', 'submitted']));
  else if (filter !== 'all') conds.push(eq(qcInspections.status, filter));
  if (f.source) conds.push(eq(qcInspections.source, f.source));
  if (f.result) conds.push(eq(qcInspections.result, f.result));
  const rows = await tx.select().from(qcInspections).where(and(...conds)).orderBy(filter === 'approved' ? desc(qcInspections.approvedAt) : asc(qcInspections.createdAt)).limit(500);
  const people = await peopleById(tx, rows.flatMap((r) => [r.inspectorId, r.approverId]));
  const q = (f.q ?? '').toLowerCase();
  const hidden = await hiddenIds(tx, ctx);
  return rows
    .filter((r) => !hidden.has(r.id))
    .filter((r) => !q || `${r.number} ${r.sourceRef} ${r.title} ${r.party ?? ''}`.toLowerCase().includes(q))
    .map((r) => ({
      id: r.id,
      number: r.number,
      source: r.source as QcSource,
      sourceRef: r.sourceRef,
      title: r.title,
      party: r.party,
      round: r.round,
      status: r.status as QcStatus,
      statusLabel: QC_STATUS[r.status as QcStatus]?.label ?? r.status,
      result: r.result as 'pass' | 'fail' | null,
      inspector: r.inspectorId ? (people.get(r.inspectorId) ?? '') : '',
      approver: r.approverId ? (people.get(r.approverId) ?? '') : '',
      createdAt: r.createdAt.toISOString(),
      approvedAt: r.approvedAt?.toISOString() ?? null,
      waitingHours: Math.round((Date.now() - r.createdAt.getTime()) / 36e5),
    }));
}
export type QcRow = Awaited<ReturnType<typeof listInspections>>[number];

export async function inspectionDetail(tx: Tx, ctx: SessionContext, id: string) {
  const me = await myRole(tx, ctx);
  const [r] = await tx.select().from(qcInspections).where(and(eq(qcInspections.id, id), eq(qcInspections.companyId, ctx.companyId)));
  if (!r) return null;
  if ((await hiddenIds(tx, ctx)).has(r.id)) return null; // another team's project
  const [events, history] = await Promise.all([
    tx.select().from(qcEvents).where(eq(qcEvents.inspectionId, r.id)).orderBy(desc(qcEvents.createdAt)),
    tx
      .select({ id: qcInspections.id, number: qcInspections.number, round: qcInspections.round, status: qcInspections.status, result: qcInspections.result, ncr: qcInspections.ncr, approvedAt: qcInspections.approvedAt })
      .from(qcInspections)
      .where(and(eq(qcInspections.companyId, ctx.companyId), eq(qcInspections.source, r.source), eq(qcInspections.sourceId, r.sourceId)))
      .orderBy(asc(qcInspections.round)),
  ]);
  const people = await peopleById(tx, [r.inspectorId, r.approverId, r.requestedBy, ...events.map((e) => e.byId)]);
  const name = (x: string | null) => (x ? (people.get(x) ?? '') : '');
  const status = r.status as QcStatus;
  const control = await processThread(tx, ctx, 'qc_inspection', r.id);
  const turn = status === 'submitted' ? await finalTurn(tx, ctx.companyId, r.id) : null;
  const finals = finalApproversOf(await loadConfig(tx, ctx.companyId));
  const after = turn ? finals[Math.min(await stepOf(tx, FINAL, r.id), finals.length - 1) + 1] : undefined;
  return {
    control,
    me,
    insp: {
      ...r,
      status,
      source: r.source as QcSource,
      details: r.details as { label: string; value: string }[],
      items: r.items as { item: string; qty: number; unit: string }[],
      checklist: r.checklist as string[],
      documents: r.documents as { name: string; url: string }[],
      findings: r.findings as Finding[],
      inspector: name(r.inspectorId),
      approver: name(r.approverId),
      requestedByName: name(r.requestedBy),
      createdAt: r.createdAt.toISOString(),
      inspectedAt: r.inspectedAt?.toISOString() ?? null,
      approvedAt: r.approvedAt?.toISOString() ?? null,
    },
    rounds: history.map((h) => ({ ...h, approvedAt: h.approvedAt?.toISOString() ?? null })),
    events: events.map((e) => ({ id: e.id, text: e.text, by: name(e.byId), at: e.createdAt.toISOString() })),
    can: {
      inspect: status === 'pending' && hasRole(me, 'inspector'),
      approve: !!turn && hasRole(me, turn),
    },
    /** Whose turn it is for final approval (submitted only). */
    turn: turn ? roleLabel(turn) : null,
    /** Who gets the report when the QC engineer submits it; finalOnSubmit = no final approval is set. */
    firstFinal: finals[0] ? roleLabel(finals[0]) : '',
    finalOnSubmit: finals.length === 0,
    /** Who approves after the current box (null = the current box gives final approval). */
    next: after ? roleLabel(after) : null,
  };
}
export type QcDetail = NonNullable<Awaited<ReturnType<typeof inspectionDetail>>>;

/** Names an inspection for GM process control. */
export async function describeInspection(tx: Tx, companyId: string, id: string) {
  const [r] = await tx.select({ number: qcInspections.number, title: qcInspections.title }).from(qcInspections).where(and(eq(qcInspections.id, id), eq(qcInspections.companyId, companyId)));
  return r ? { ref: r.number, title: r.title, href: `/quality/inspection?id=${id}` } : null;
}

/** An inspection belongs to what is inspected: the purchase, the work order, or the material request a store receipt was for. */
export async function inspectionParents(tx: Tx, companyId: string, id: string) {
  const [r] = await tx.select({ source: qcInspections.source, sourceId: qcInspections.sourceId }).from(qcInspections).where(and(eq(qcInspections.id, id), eq(qcInspections.companyId, companyId)));
  if (!r) return [];
  if (r.source === 'direct') return [];
  if (r.source === 'purchase') return [{ entity: 'proc_request' as const, id: r.sourceId }];
  if (r.source === 'production') return [{ entity: 'work_order' as const, id: r.sourceId }];
  const [rc] = await tx.select({ mrId: prodReceipts.mrId, purchaseId: prodReceipts.purchaseId }).from(prodReceipts).where(eq(prodReceipts.id, r.sourceId));
  return [
    ...(rc?.mrId ? [{ entity: 'mat_request' as const, id: rc.mrId }] : []),
    ...(rc?.purchaseId ? [{ entity: 'proc_request' as const, id: rc.purchaseId }] : []),
  ];
}

const directInput = z.object({
  title: z.string().trim().min(3, 'Say what is to be inspected').max(200),
  reference: z.string().trim().max(60).optional(),
  party: z.string().trim().max(160).optional(),
  notes: z.string().trim().max(2000).optional(),
  items: z.array(z.object({ item: z.string().trim().min(1).max(200), qty: z.number().min(0).max(1e9), unit: z.string().trim().min(1).max(20) })).min(1, 'Add at least one item to inspect').max(100),
  checklist: z.array(z.string().trim().min(1).max(200)).max(60).default([]),
});

/**
 * An inspection raised in Quality itself: for companies that use Quality on its own, and for
 * ad-hoc checks. It follows the same path (QC engineer inspects, QC manager approves) and ends
 * with the final report; no other portal is waiting for the result.
 */
export async function createDirect(tx: Tx, ctx: ActionContext, raw: z.input<typeof directInput>) {
  requireRole(await myRole(tx, ctx), 'inspector', 'manager');
  const v = directInput.parse(raw);
  const req = { source: 'direct' as const, sourceId: crypto.randomUUID(), sourceRef: v.reference || 'Direct', title: v.title, party: v.party || null, details: v.notes ? [{ label: 'Notes', value: v.notes }] : [], items: v.items, checklist: v.checklist, documents: [] };
  try {
    // In a savepoint, so a database that has not had migration 0031 yet gives a clear message.
    const row = await tx.transaction((sp) => requestInspection(sp, ctx, req));
    return { id: row.id, number: row.number };
  } catch (err) {
    if (/qc_inspections_source_check/.test(String(err) + String((err as { cause?: unknown })?.cause ?? ''))) {
      throw new Error('Direct inspections switch on after the latest database update. Ask the person who runs SteelConnect360 for your company.');
    }
    throw err;
  }
}

/** Kinds of inspection this company can have: direct ones always, the rest when their portal is on. */
export async function sourcesOn(tx: Tx, ctx: SessionContext): Promise<QcSource[]> {
  const on = (await tx.select({ portal: companyPortals.portal }).from(companyPortals).where(and(eq(companyPortals.companyId, ctx.companyId), eq(companyPortals.enabled, true)))).map((r) => r.portal);
  return SOURCE_IDS.filter((s) => !SOURCE_NEEDS[s] || on.includes(SOURCE_NEEDS[s]!));
}
