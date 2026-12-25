'use server';
// Server actions of the CRM: each runs as the signed-in member in one RLS transaction, and only
// for people who may open the CRM. The server functions check the CRM role again.
import { runPortalAction } from '@orbit/core/next';
import { admin, attendance, bookings, leads, portals, tasks, units, whatsapp } from './server';

const PORTAL = 'estatedesk';
type In<F> = F extends (tx: never, ctx: never, input: infer I) => unknown ? I : never;

export async function createLeadAction(i: In<typeof leads.create>) { return runPortalAction(PORTAL, (tx, ctx) => leads.create(tx, ctx, i)); }
export async function updateLeadAction(i: In<typeof leads.update>) { return runPortalAction(PORTAL, (tx, ctx) => leads.update(tx, ctx, i)); }
export async function setStageAction(i: In<typeof leads.setStage>) { return runPortalAction(PORTAL, (tx, ctx) => leads.setStage(tx, ctx, i)); }
export async function assignAction(i: In<typeof leads.assign>) { return runPortalAction(PORTAL, (tx, ctx) => leads.assign(tx, ctx, i)); }
export async function addNoteAction(i: In<typeof leads.addNote>) { return runPortalAction(PORTAL, (tx, ctx) => leads.addNote(tx, ctx, i)); }
export async function importLeadsAction(i: In<typeof leads.importRows>) { return runPortalAction(PORTAL, (tx, ctx) => leads.importRows(tx, ctx, i)); }

export async function saveProjectAction(i: In<typeof units.saveProject>) { return runPortalAction(PORTAL, (tx, ctx) => units.saveProject(tx, ctx, i)); }
export async function addTowerAction(i: In<typeof units.addTower>) { return runPortalAction(PORTAL, (tx, ctx) => units.addTower(tx, ctx, i)); }
export async function changeUnitsAction(i: In<typeof units.changeUnits>) { return runPortalAction(PORTAL, (tx, ctx) => units.changeUnits(tx, ctx, i)); }
export async function removeUnitsAction(i: In<typeof units.removeUnits>) { return runPortalAction(PORTAL, (tx, ctx) => units.removeUnits(tx, ctx, i)); }
export async function updateUnitAction(i: In<typeof units.updateUnit>) { return runPortalAction(PORTAL, (tx, ctx) => units.updateUnit(tx, ctx, i)); }
export async function holdUnitAction(i: In<typeof units.hold>) { return runPortalAction(PORTAL, (tx, ctx) => units.hold(tx, ctx, i)); }
export async function releaseUnitAction(i: In<typeof units.release>) { return runPortalAction(PORTAL, (tx, ctx) => units.release(tx, ctx, i)); }
export async function shareSheetAction(i: In<typeof units.shareSheet>) { return runPortalAction(PORTAL, (tx, ctx) => units.shareSheet(tx, ctx, i)); }
export async function askDiscountAction(i: In<typeof units.askDiscount>) { return runPortalAction(PORTAL, (tx, ctx) => units.askDiscount(tx, ctx, i)); }
export async function decideDiscountAction(i: In<typeof units.decideDiscount>) { return runPortalAction(PORTAL, (tx, ctx) => units.decideDiscount(tx, ctx, i)); }

export async function bookAction(i: In<typeof bookings.book>) { return runPortalAction(PORTAL, (tx, ctx) => bookings.book(tx, ctx, i)); }
export async function cancelBookingAction(i: In<typeof bookings.cancel>) { return runPortalAction(PORTAL, (tx, ctx) => bookings.cancel(tx, ctx, i)); }
export async function raiseInvoiceAction(i: In<typeof bookings.raise>) { return runPortalAction(PORTAL, (tx, ctx) => bookings.raise(tx, ctx, i)); }
export async function receiveAction(i: In<typeof bookings.receive>) { return runPortalAction(PORTAL, (tx, ctx) => bookings.receive(tx, ctx, i)); }

export async function createTaskAction(i: In<typeof tasks.create>) { return runPortalAction(PORTAL, (tx, ctx) => tasks.create(tx, ctx, i)); }
export async function completeTaskAction(i: In<typeof tasks.complete>) { return runPortalAction(PORTAL, (tx, ctx) => tasks.complete(tx, ctx, i)); }

export async function startCheckInAction(i: In<typeof attendance.start>) { return runPortalAction(PORTAL, (tx, ctx) => attendance.start(tx, ctx, i)); }
export async function confirmCheckInAction(i: In<typeof attendance.confirm>) { return runPortalAction(PORTAL, (tx, ctx) => attendance.confirm(tx, ctx, i)); }
export async function checkOutAction() { return runPortalAction(PORTAL, (tx, ctx) => attendance.checkOut(tx, ctx)); }

export async function openChatAction(i: In<typeof whatsapp.openChat>) { return runPortalAction(PORTAL, (tx, ctx) => whatsapp.openChat(tx, ctx, i)); }
export async function markReadAction(i: In<typeof whatsapp.markRead>) { return runPortalAction(PORTAL, (tx, ctx) => whatsapp.markRead(tx, ctx, i)); }
export async function sendMessageAction(i: In<typeof whatsapp.prepare>) {
  const p = await runPortalAction(PORTAL, (tx, ctx) => whatsapp.prepare(tx, ctx, i));
  if (!p.ok) return p;
  const sent = await whatsapp.deliver(p.data);
  const r = await runPortalAction(PORTAL, (tx, ctx) => whatsapp.finish(tx, ctx, p.data.id, sent));
  return r.ok && !r.data.sent ? { ok: false as const, error: `Not sent: ${r.data.error}` } : r;
}
export async function saveTemplateAction(i: In<typeof whatsapp.saveTemplate>) { return runPortalAction(PORTAL, (tx, ctx) => whatsapp.saveTemplate(tx, ctx, i)); }
export async function connectWhatsAppAction(i: In<typeof whatsapp.connect>) { return runPortalAction(PORTAL, (tx, ctx) => whatsapp.connect(tx, ctx, i)); }
export async function disconnectWhatsAppAction() { return runPortalAction(PORTAL, (tx, ctx) => whatsapp.disconnect(tx, ctx)); }

export async function saveSettingsAction(i: In<typeof admin.saveSettings>) { return runPortalAction(PORTAL, (tx, ctx) => admin.saveSettings(tx, ctx, i)); }
export async function addSiteAction(i: In<typeof admin.addSite>) { return runPortalAction(PORTAL, (tx, ctx) => admin.addSite(tx, ctx, i)); }
export async function removeSiteAction(i: In<typeof admin.removeSite>) { return runPortalAction(PORTAL, (tx, ctx) => admin.removeSite(tx, ctx, i)); }
export async function addRuleAction(i: In<typeof admin.addRule>) { return runPortalAction(PORTAL, (tx, ctx) => admin.addRule(tx, ctx, i)); }
export async function removeRuleAction(i: In<typeof admin.removeRule>) { return runPortalAction(PORTAL, (tx, ctx) => admin.removeRule(tx, ctx, i)); }
export async function rotateSecretAction() { return runPortalAction(PORTAL, (tx, ctx) => admin.rotateSecret(tx, ctx)); }
export async function addPortalAction(i: In<typeof portals.add>) { return runPortalAction(PORTAL, (tx, ctx) => portals.add(tx, ctx, i)); }
export async function removePortalAction(i: In<typeof portals.remove>) { return runPortalAction(PORTAL, (tx, ctx) => portals.remove(tx, ctx, i)); }
export async function askedPortalAction(i: In<typeof portals.asked>) { return runPortalAction(PORTAL, (tx, ctx) => portals.asked(tx, ctx, i)); }
export async function newPortalKeyAction(i: In<typeof portals.newKey>) { return runPortalAction(PORTAL, (tx, ctx) => portals.newKey(tx, ctx, i)); }
export async function portalOwnerAction(i: In<typeof portals.setOwner>) { return runPortalAction(PORTAL, (tx, ctx) => portals.setOwner(tx, ctx, i)); }
export async function matchListingAction(i: In<typeof portals.match>) { return runPortalAction(PORTAL, (tx, ctx) => portals.match(tx, ctx, i)); }
export async function saveTargetAction(i: In<typeof admin.saveTarget>) { return runPortalAction(PORTAL, (tx, ctx) => admin.saveTarget(tx, ctx, i)); }
export async function loadSampleAction() { return runPortalAction(PORTAL, (tx, ctx) => admin.loadSample(tx, ctx)); }
export async function removeSampleAction() { return runPortalAction(PORTAL, (tx, ctx) => admin.removeSample(tx, ctx)); }
