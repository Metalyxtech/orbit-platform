'use server';
// Server actions for Home > Project teams: team sets (saved groups of people) and applying them.
import { revalidatePath } from 'next/cache';
import { runAction } from './next/index';
import { applyTeamSet, deleteTeamSet, saveTeamSet, setProjectTrade } from './team-sets';
import type { ProjectKind } from './teams';

const done = <T extends { ok: boolean }>(res: T) => {
  if (res.ok) revalidatePath('/', 'layout');
  return res;
};

export async function saveTeamSetAction(input: { id?: string | null; name: string; trade?: string | null; memberIds: string[] }) {
  return done(await runAction((tx, ctx) => saveTeamSet(tx, ctx, input)));
}
export async function deleteTeamSetAction(input: { id: string }) {
  return done(await runAction((tx, ctx) => deleteTeamSet(tx, ctx, input)));
}
export async function applyTeamSetAction(input: { kind: ProjectKind; key: string; setId: string }) {
  return done(await runAction((tx, ctx) => applyTeamSet(tx, ctx, input)));
}
export async function setProjectTradeAction(input: { key: string; trade: string | null }) {
  return done(await runAction((tx, ctx) => setProjectTrade(tx, ctx, input)));
}
