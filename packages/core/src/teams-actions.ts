'use server';
// Server action for Management → Project teams.
import { revalidatePath } from 'next/cache';
import { runAction } from './next/index';
import { addProject, saveTeam, type ProjectKind } from './teams';
import { unlinkProject } from './team-sets';

export async function addProjectAction(input: { code: string; name: string }) {
  const res = await runAction((tx, ctx) => addProject(tx, ctx, input));
  if (res.ok) revalidatePath('/', 'layout');
  return res;
}

export async function saveTeamAction(input: { kind: ProjectKind; key: string; memberIds: string[] }) {
  // Changed by hand: the project no longer follows a team set.
  const res = await runAction(async (tx, ctx) => {
    const r = await saveTeam(tx, ctx, input);
    await unlinkProject(tx, ctx.companyId, input.key);
    return r;
  });
  if (res.ok) revalidatePath('/', 'layout');
  return res;
}
