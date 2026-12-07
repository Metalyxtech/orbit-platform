'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { saveRateAction } from '@orbit/core/costing-actions';
import type { RatePerson } from '@orbit/core/costing';
import { useToast } from '@orbit/ui';

const ROLE: Record<string, string> = { employee: 'Staff', supervisor: 'Supervisor', project_manager: 'Manager', company_admin: 'Company admin', management: 'Management' };

/** One row per person: type the cost per hour (and overtime) and save. */
export function RatesClient({ people, canEdit, currency, missingFirst }: { people: RatePerson[]; canEdit: boolean; currency: string; missingFirst: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(missingFirst);
  const [draft, setDraft] = useState<Record<string, { hourly: string; overtime: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  // A changed cost applies to weeks locked from now on; a manager can also re-price weeks already locked.
  const [reprice, setReprice] = useState(false);

  const missing = people.filter((p) => !p.rate);
  const waiting = missing.filter((p) => p.lockedHours > 0);
  const shown = people
    .filter((p) => (!onlyMissing || !p.rate) && `${p.name} ${p.title ?? ''}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => Number(!!a.rate) - Number(!!b.rate) || b.lockedHours - a.lockedHours || a.name.localeCompare(b.name));

  async function save(p: RatePerson) {
    const d = draft[p.id];
    if (!d || !(Number(d.hourly) > 0)) return toast('Enter the cost per hour', 'bad');
    setBusy(p.id);
    const res = await saveRateAction({
      membershipId: p.id,
      hourly: Number(d.hourly),
      overtime: Number(d.overtime) > 0 ? Number(d.overtime) : undefined,
      repriceLocked: !!p.rate && canEdit && reprice,
    });
    setBusy(null);
    if (!res.ok) return toast(res.error, 'bad');
    toast(`Saved ${p.name}'s cost.`);
    setDraft(({ [p.id]: _, ...rest }) => rest);
    router.refresh();
  }

  return (
    <>
      {waiting.length > 0 && (
        <div className="o-banner hivis">
          <strong>{waiting.length} {waiting.length === 1 ? 'person has' : 'people have'} locked hours without a cost</strong>, so those hours are not in the project cost report yet.
        </div>
      )}
      <div className="o-row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <input className="o-input" style={{ width: 240 }} placeholder="Search name or title" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="o-row" style={{ gap: 6, fontSize: 13 }}>
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Only people without a cost ({missing.length})
        </label>
        {canEdit && (
          <label className="o-row" style={{ gap: 6, fontSize: 13 }} title="Off: a changed cost applies to weeks locked from now on. On: weeks already locked are re-priced too.">
            <input type="checkbox" checked={reprice} onChange={(e) => setReprice(e.target.checked)} /> When I change a cost, also re-price weeks already locked
          </label>
        )}
      </div>
      <div className="o-panel flush" style={{ overflowX: 'auto' }}>
        <table className="o-table">
          <thead>
            <tr>
              <th>Person</th>
              <th className="num">Locked hours</th>
              <th className="num">Cost per hour ({currency})</th>
              <th className="num">Overtime per hour</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={5} className="faint">
                  {onlyMissing ? 'Everyone has a cost.' : 'Nobody matches.'}
                </td>
              </tr>
            )}
            {shown.map((p) => {
              const locked = !!p.rate && !canEdit;
              const d = draft[p.id] ?? { hourly: p.rate ? String(p.rate.hourly) : '', overtime: p.rate ? String(p.rate.overtime) : '' };
              const changed = !!draft[p.id];
              const set = (k: 'hourly' | 'overtime', v: string) => setDraft((x) => ({ ...x, [p.id]: { ...d, [k]: v } }));
              return (
                <tr key={p.id}>
                  <td>
                    <strong>{p.name}</strong>{' '}
                    <span className="muted" style={{ fontSize: 12 }}>
                      {p.title || ROLE[p.role] || p.role}
                      {p.crew ? ' · crew, no login' : ''}
                    </span>
                    {!p.rate && <span className="o-chip hivis"> no cost</span>}
                  </td>
                  <td className="num">{p.lockedHours ? p.lockedHours.toFixed(1) : '-'}</td>
                  <td className="num">
                    <input
                      className="o-input"
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      aria-label={`${p.name} cost per hour`}
                      style={{ width: 110, textAlign: 'right' }}
                      disabled={locked}
                      value={d.hourly}
                      onChange={(e) => set('hourly', e.target.value)}
                    />
                  </td>
                  <td className="num">
                    <input
                      className="o-input"
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      aria-label={`${p.name} overtime per hour`}
                      style={{ width: 110, textAlign: 'right' }}
                      disabled={locked}
                      placeholder={Number(d.hourly) > 0 ? (Number(d.hourly) * 1.5).toFixed(2) : '×1.5'}
                      value={d.overtime}
                      onChange={(e) => set('overtime', e.target.value)}
                    />
                  </td>
                  <td style={{ width: 90 }}>
                    {locked ? (
                      <span className="faint" style={{ fontSize: 12 }}>
                        Manager edits
                      </span>
                    ) : (
                      <button type="button" className="o-btn small primary" disabled={!changed || busy === p.id} onClick={() => save(p)}>
                        Save
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
