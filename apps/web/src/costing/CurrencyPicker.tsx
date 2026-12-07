'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { setCostCurrencyAction } from '@orbit/core/costing-actions';
import { COST_CURRENCY_CODES, COST_CURRENCY_GROUPS } from '@orbit/core/costing-currencies';
import { useToast } from '@orbit/ui';

/** GM: the currency project costs are entered and reported in, grouped by region. Amounts are not converted. */
export function CurrencyPicker({ currency }: { currency: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function change(next: string) {
    if (next === currency) return;
    if (!window.confirm(`Show project costs in ${next}? Amounts already entered are not converted, so re-enter cost rates in ${next} if they were in ${currency}.`)) return;
    setBusy(true);
    const res = await setCostCurrencyAction({ currency: next });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast(`Project costs are now in ${next}.`);
    router.refresh();
  }

  return (
    <label className="o-row" style={{ gap: 8, fontSize: 13 }}>
      Currency
      <select className="o-input" style={{ width: 'auto' }} value={currency} disabled={busy} onChange={(e) => change(e.target.value)} aria-label="Cost currency">
        {!COST_CURRENCY_CODES.has(currency) && <option value={currency}>{currency}</option>}
        {COST_CURRENCY_GROUPS.map((g) => (
          <optgroup key={g.region} label={g.region}>
            {g.list.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} · {c.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
