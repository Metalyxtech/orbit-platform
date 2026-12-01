import { z } from 'zod';
import type { Tx } from '@orbit/db';
import { TRADES } from '../trades';
import { loadConfig, saveConfig } from './shared';

// The trade forms a company works in, set by Super Admin on the company page (the company admin
// sets the same list in Production settings). Any mix of trades, from either operation type.

/** The trades chosen for a company (empty: all of its company type's trades). */
export async function companyTrades(tx: Tx, companyId: string): Promise<string[]> {
  return (await loadConfig(tx, companyId)).trades;
}

const tradesInput = z.array(z.string().refine((t) => TRADES.some((x) => x.id === t), 'Unknown trade')).max(50);

/** Saves the company's trades; returns their names for the change log. */
export async function setCompanyTrades(tx: Tx, companyId: string, raw: string[]) {
  const trades = [...new Set(tradesInput.parse(raw))];
  const old = await loadConfig(tx, companyId);
  await saveConfig(tx, companyId, { ...old, trades });
  return trades.map((t) => TRADES.find((x) => x.id === t)!.name);
}
