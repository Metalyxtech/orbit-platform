'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Industry } from '@orbit/core';
import { TradePicker } from '@orbit/portal-production/trade-picker';
import { Button, useToast } from '@orbit/ui';
import { setCompanyTradesAction } from '../../actions';

/** Super Admin > company > Trade forms: the kinds of work the company does, any mix. */
export function TradeFormsPanel({ companyId, industry, trades }: { companyId: string; industry: Industry; trades: string[] }) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = useState(trades);
  const [busy, setBusy] = useState(false);
  const changed = value.length !== trades.length || value.some((t) => !trades.includes(t));
  async function save() {
    setBusy(true);
    const res = await setCompanyTradesAction(companyId, value);
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast('Trade forms saved. The company sees them in Production now.');
    router.refresh();
  }
  return (
    <div className="o-panel">
      <div className="o-panel-head">
        <h2>Trade forms</h2>
        <Button size="small" variant="primary" disabled={busy || !changed} onClick={() => void save()}>
          {changed ? 'Save' : 'Saved'}
        </Button>
      </div>
      <p className="faint" style={{ fontSize: 12, marginTop: 0 }}>
        For companies doing more than one kind of work, for example structural steel and rebar, or fabrication and machining. The company admin can change this too, in Production settings.
      </p>
      <TradePicker own={industry} value={value} onChange={setValue} disabled={busy} />
    </div>
  );
}
