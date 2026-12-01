'use server';
// Server actions for the Purchase portal: each runs as the signed-in member in one RLS transaction.
import { runPortalAction } from '@orbit/core/next';

/** Every action here needs access to this portal (checked again server-side: actions can be called directly). */
const PORTAL = 'procurement';
import { admin, opening, quoteFiles, receiptFiles, requests, stock, suppliers } from './server';

type In<F> = F extends (tx: never, ctx: never, input: infer I) => unknown ? I : never;

export async function createRequestAction(input: In<typeof requests.createRequest>) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.createRequest(tx, ctx, input));
}
export async function stockCheckAction(input: In<typeof requests.stockCheck>) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.stockCheck(tx, ctx, input));
}
export async function issueStockAction(input: { id: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.issueStock(tx, ctx, input));
}
export async function approveAction(input: { id: string; note?: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.approve(tx, ctx, input));
}
export async function rejectAction(input: { id: string; note?: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.reject(tx, ctx, input));
}
export async function addQuoteAction(input: In<typeof requests.addQuote>) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.addQuote(tx, ctx, input));
}
export async function startQuoteUploadAction(input: In<typeof quoteFiles.startQuoteUpload>) {
  return runPortalAction(PORTAL, (tx, ctx) => quoteFiles.startQuoteUpload(tx, ctx, input));
}
export async function confirmQuoteUploadAction(input: { fileId: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => quoteFiles.confirmQuoteUpload(tx, ctx, input));
}
export async function awardAction(input: { id: string; quoteId: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.award(tx, ctx, input));
}
export async function issuePoAction(input: { id: string; checks: string[] }) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.issuePo(tx, ctx, input));
}
export async function receiveAction(input: In<typeof requests.receive>) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.receive(tx, ctx, input));
}
export async function requestReinspectionAction(input: { id: string; note: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.requestReinspection(tx, ctx, input));
}
export async function acceptWithoutQcAction(input: { id: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.acceptWithoutQc(tx, ctx, input));
}
export async function invoiceAction(input: In<typeof requests.matchInvoice>) {
  return runPortalAction(PORTAL, (tx, ctx) => requests.matchInvoice(tx, ctx, input));
}
export async function addItemAction(input: In<typeof stock.addItem>) {
  return runPortalAction(PORTAL, (tx, ctx) => stock.addItem(tx, ctx, input));
}
export async function stockEntryAction(input: In<typeof stock.stockEntry>) {
  return runPortalAction(PORTAL, (tx, ctx) => stock.stockEntry(tx, ctx, input));
}
export async function addSupplierAction(input: In<typeof suppliers.addSupplier>) {
  return runPortalAction(PORTAL, (tx, ctx) => suppliers.addSupplier(tx, ctx, input));
}
export async function applyTemplateAction(input: { template: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => admin.applyTemplate(tx, ctx, input));
}
export async function saveWorkflowAction(input: In<typeof admin.saveWorkflow>) {
  return runPortalAction(PORTAL, (tx, ctx) => admin.saveWorkflow(tx, ctx, input));
}
export async function saveFormAction(input: In<typeof admin.saveForm>) {
  return runPortalAction(PORTAL, (tx, ctx) => admin.saveForm(tx, ctx, input));
}
export async function saveLevelsAction(input: In<typeof admin.saveLevels>) {
  return runPortalAction(PORTAL, (tx, ctx) => admin.saveLevels(tx, ctx, input));
}
export async function saveMoneyAction(input: In<typeof admin.saveMoney>) {
  return runPortalAction(PORTAL, (tx, ctx) => admin.saveMoney(tx, ctx, input));
}
export async function setPurchaseRoleAction(input: { membershipId: string; role: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => admin.setPurchaseRole(tx, ctx, input));
}
export async function addIndustryCheckAction(input: { id: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => admin.addIndustryCheck(tx, ctx, input));
}
export async function removeIndustryCheckAction(input: { id: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => admin.removeIndustryCheck(tx, ctx, input));
}
export async function setAdminCoversAction(input: { membershipId: string; roles: string[] }) {
  return runPortalAction(PORTAL, (tx, ctx) => admin.setAdminCovers(tx, ctx, input));
}

export async function startReceiptUploadAction(input: In<typeof receiptFiles.startReceiptUpload>) {
  return runPortalAction(PORTAL, (tx, ctx) => receiptFiles.startReceiptUpload(tx, ctx, input));
}
export async function confirmReceiptUploadAction(input: { fileId: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => receiptFiles.confirmReceiptUpload(tx, ctx, input));
}
export async function importOpeningStockAction(input: { rows: unknown; dryRun: boolean }) {
  return runPortalAction(PORTAL, (tx, ctx) => opening.importOpeningStock(tx, ctx, input));
}
export async function undoOpeningStockAction(input: { reference: string }) {
  return runPortalAction(PORTAL, (tx, ctx) => opening.undoOpeningStock(tx, ctx, input));
}
