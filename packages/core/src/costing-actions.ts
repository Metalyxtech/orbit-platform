'use server';
// Server actions for project costing (Timesheet > Cost rates, Home > Project costs).
import { revalidatePath } from 'next/cache';
import { addCostItem, removeCostItem, saveRate, setCostCurrency } from './costing';
import { runAction } from './next/index';

export async function saveRateAction(input: { membershipId: string; hourly: number; overtime?: number; repriceLocked?: boolean }) {
  const { repriceLocked, ...rate } = input;
  const res = await runAction((tx, ctx) => saveRate(tx, ctx, rate, { repriceLocked: !!repriceLocked }));
  if (res.ok) revalidatePath('/', 'layout');
  return res;
}

export async function addCostItemAction(input: { projectId: string; kind: 'manager' | 'other'; label: string; amount: number }) {
  const res = await runAction((tx, ctx) => addCostItem(tx, ctx, input));
  if (res.ok) revalidatePath('/', 'layout');
  return res;
}

export async function removeCostItemAction(input: { id: string }) {
  const res = await runAction((tx, ctx) => removeCostItem(tx, ctx, input));
  if (res.ok) revalidatePath('/', 'layout');
  return res;
}

export async function setCostCurrencyAction(input: { currency: string }) {
  const res = await runAction((tx, ctx) => setCostCurrency(tx, ctx, input));
  if (res.ok) revalidatePath('/', 'layout');
  return res;
}
