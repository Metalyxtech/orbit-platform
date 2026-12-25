'use server';
import { revalidatePath } from 'next/cache';
import { runAction } from '@orbit/core/next';
import { saveManyAccess, savePersonAccess, type SaveAccess, type SaveMany } from '@/company-admin/access';
import { addPerson, changePersonPortal, removePerson, setPersonPortalRole } from '@/company-admin/people';
import { cancelCompanyPortal, requestCompanyPortal } from '@/company-admin/portals';
import { savePurchaseLevels, setTimesheetRole } from '@/company-admin/approvals';

type In<F> = F extends (tx: never, ctx: never, input: infer I) => unknown ? I : never;

export async function requestCompanyPortalAction(input: { portal: string }) {
  return runAction((tx, ctx) => requestCompanyPortal(tx, ctx, input));
}
export async function cancelCompanyPortalAction(input: { portal: string }) {
  return runAction((tx, ctx) => cancelCompanyPortal(tx, ctx, input));
}
export async function changePersonPortalAction(input: In<typeof changePersonPortal>) {
  return runAction((tx, ctx) => changePersonPortal(tx, ctx, input));
}
export async function setPersonPortalRoleAction(input: In<typeof setPersonPortalRole>) {
  return runAction((tx, ctx) => setPersonPortalRole(tx, ctx, input));
}
export async function addPersonAction(input: In<typeof addPerson>) {
  const res = await runAction((tx, ctx) => addPerson(tx, ctx, input));
  if (res.ok) revalidatePath('/manage/company/people');
  return res;
}
/** Remove from company (typed confirmation). The dialog refreshes the list when it closes. */
export async function removePersonAction(membershipId: string, typed: string) {
  const res = await runAction((tx, ctx) => removePerson(tx, ctx, { membershipId, typed }));
  return res.ok ? { ok: true as const, summary: res.data.summary, billing: res.data.billing } : { ok: false as const, error: res.error };
}
export async function savePurchaseLevelsAction(input: In<typeof savePurchaseLevels>) {
  const res = await runAction((tx, ctx) => savePurchaseLevels(tx, ctx, input));
  if (res.ok) revalidatePath('/manage/company/people');
  return res;
}
export async function setTimesheetRoleAction(input: In<typeof setTimesheetRole>) {
  const res = await runAction((tx, ctx) => setTimesheetRole(tx, ctx, input));
  if (res.ok) revalidatePath('/manage/company/people');
  return res;
}
/** A person's page: details, portals, projects and sites, saved together. */
export async function savePersonAccessAction(input: SaveAccess) {
  const res = await runAction((tx, ctx) => savePersonAccess(tx, ctx, input));
  if (res.ok) revalidatePath('/', 'layout');
  return res;
}
export async function saveManyAccessAction(input: SaveMany) {
  const res = await runAction((tx, ctx) => saveManyAccess(tx, ctx, input));
  if (res.ok) revalidatePath('/', 'layout');
  return res;
}
