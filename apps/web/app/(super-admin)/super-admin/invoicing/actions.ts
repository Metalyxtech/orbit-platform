'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { asSuperAdmin } from '@/activity/platform';
import { saveSeller, type sellerInput } from '@/billing/invoices';
import { requireSuperAdmin } from '../guard';

/** Super Admin > Invoicing: saves Metalyx Technologies' details printed on every invoice. */
export async function saveSellerAction(input: z.input<typeof sellerInput>): Promise<{ ok: true } | { ok: false; error: string }> {
  const userId = await requireSuperAdmin();
  try {
    await asSuperAdmin(userId, (tx) => saveSeller(tx, userId, input));
  } catch (err) {
    // Our own messages are plain Errors; database errors never reach the screen.
    const msg = err instanceof z.ZodError ? (err.issues[0]?.message ?? 'Check the form') : err instanceof Error && err.constructor === Error ? err.message : 'Could not save. Try again.';
    if (msg === 'Could not save. Try again.') console.error('saveSeller failed', err);
    return { ok: false, error: msg };
  }
  revalidatePath('/super-admin/invoicing');
  return { ok: true };
}
