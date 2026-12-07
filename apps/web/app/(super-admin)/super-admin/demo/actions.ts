'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@orbit/core/next';
import { requireSuperAdmin } from '../guard';
import { createDemoSpace, setDemoOpen, topUpDemoSpace } from './seed';

// Super Admin > Demo space. Forms post here; the page shows the result from the query string.

const back = (msg: string, tone: 'ok' | 'bad' = 'ok') => redirect(`/super-admin/demo?${tone}=${encodeURIComponent(msg)}`);

export async function createDemoAction() {
  const userId = await requireSuperAdmin();
  let msg: string;
  try {
    const r = await createDemoSpace(await getDb(), userId);
    msg = `Demo space created with ${r.people} people.`;
  } catch (err) {
    console.error('demo space create failed', err);
    back(err instanceof Error && /already exists/.test(err.message) ? err.message : 'The demo space could not be created. See the server log.', 'bad');
  }
  revalidatePath('/super-admin', 'layout');
  back(msg!);
}

export async function setDemoOpenAction(form: FormData) {
  await requireSuperAdmin();
  const open = form.get('open') === '1';
  await setDemoOpen(await getDb(), open);
  revalidatePath('/super-admin', 'layout');
  back(open ? 'Demo space switched on.' : 'Demo space switched off: nobody can sign in to it.');
}

export async function topUpDemoAction() {
  const userId = await requireSuperAdmin();
  let msg: string;
  try {
    const r = await topUpDemoSpace(await getDb(), userId);
    msg = r.added.length ? `Added ${r.added.length} people: ${r.added.join(', ')}.` : 'Everyone is already in the demo space.';
  } catch (err) {
    console.error('demo space top-up failed', err);
    back(err instanceof Error ? err.message : 'The missing people could not be added. See the server log.', 'bad');
  }
  revalidatePath('/super-admin', 'layout');
  back(msg!);
}
