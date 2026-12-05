'use server';
import { revalidatePath } from 'next/cache';
import { runAction } from '@orbit/core/next';
import { saveRoleNames } from '@/role-names';

/** Company admin saves the company's own role names. */
export async function saveRoleNamesAction(input: { company: Record<string, string>; portals: Record<string, Record<string, string>> }) {
  const res = await runAction((tx, ctx) => saveRoleNames(tx, ctx, input));
  revalidatePath('/', 'layout');
  return res;
}
