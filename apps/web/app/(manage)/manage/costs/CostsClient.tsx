'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useState } from 'react';
import { addCostItemAction, removeCostItemAction } from '@orbit/core/costing-actions';
import type { CostReport, ProjectCost } from '@orbit/core/costing';
import { Button, useToast } from '@orbit/ui';
import { moneyFmt } from '@/costing/format';

type Kind = 'manager' | 'other';

/** The project table (click a row for its breakdown and to add costs), the pending list and a CSV download. */
export function CostsClient({ report }: { report: CostReport }) {
  const router = useRouter();
  const toast = useToast();
  const m = moneyFmt(report.currency);
  const [open, setOpen] = useState<string | null>(report.projects.find((p) => p.pending.length)?.id ?? null);
  const [form, setForm] = useState<{ kind: Kind; label: string; amount: string }>({ kind: 'manager', label: '', amount: '' });
  const [busy, setBusy] = useState(false);

  function openAdd(p: ProjectCost, kind: Kind) {
    setOpen(p.id);
    setForm({ kind, label: kind === 'manager' ? 'Project manager and engineer time' : '', amount: '' });
    setTimeout(() => document.getElementById(`add-${p.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }

  async function add(p: ProjectCost) {
    setBusy(true);
    const res = await addCostItemAction({ projectId: p.id, kind: form.kind, label: form.label, amount: Number(form.amount) });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast(`Added to ${p.code}.`);
    setForm({ kind: 'other', label: '', amount: '' });
    router.refresh();
  }

  async function remove(id: string) {
    setBusy(true);
    const res = await removeCostItemAction({ id });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    router.refresh();
  }

  function download() {
    const head = ['Project', 'Name', 'Order value', 'Hours', 'Overtime hours', 'Labour', 'Purchase', 'Production material', 'Manager and engineer', 'Other', 'Total cost', 'Margin', 'Pending'];
    const q = (v: string | number | null) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const rows = report.projects.map((p) =>
      [p.code, p.name, p.orderValue, p.hours, p.overtimeHours, p.labour, p.purchase, p.material, p.managerCost, p.otherCost, p.total, p.margin, p.pending.map((x) => x.text).join('; ')].map(q).join(','),
    );
    const blob = new Blob([[head.join(','), ...rows].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `project-costs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const pending = report.projects.flatMap((p) => p.pending.map((x) => ({ p, x })));

  return (
    <>
      {pending.length > 0 && (
        <div className="o-panel" id="pending">
          <div className="o-panel-head">
            <h2>
              Still to add <span className="o-badge">{pending.length}</span>
            </h2>
          </div>
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
            The totals are only complete when these are in.
          </p>
          <table className="o-table">
            <tbody>
              {pending.map(({ p, x }, i) => (
                <tr key={i}>
                  <td style={{ width: 110 }}>
                    <strong>{p.code}</strong>
                  </td>
                  <td>{x.text}</td>
                  <td style={{ textAlign: 'right' }}>
                    {x.kind === 'rate' ? (
                      <Link className="o-btn small" href="/manage/cost-rates?missing=1">
                        Enter cost per hour
                      </Link>
                    ) : x.kind === 'material' ? (
                      <Link className="o-btn small" href="/production/stock">
                        Set material cost
                      </Link>
                    ) : (
                      <button type="button" className="o-btn small primary" onClick={() => openAdd(p, 'manager')}>
                        Add manager cost
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="o-panel flush">
        <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
          <h2>Project cost report</h2>
          <div className="o-row" style={{ gap: 8 }}>
            <Link className="o-btn small" href="/manage/cost-rates">
              Cost rates
            </Link>
            <button type="button" className="o-btn small" onClick={download}>
              Download CSV
            </button>
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="o-table">
            <thead>
              <tr>
                <th>Project</th>
                <th className="num">Order value</th>
                <th className="num">Hours</th>
                <th className="num">Labour</th>
                <th className="num">Purchase</th>
                <th className="num">Material</th>
                <th className="num">Manager</th>
                <th className="num">Other</th>
                <th className="num">Total cost</th>
                <th className="num">Margin</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {report.projects.length === 0 && (
                <tr>
                  <td colSpan={11} className="faint">
                    No projects yet.
                  </td>
                </tr>
              )}
              {report.projects.map((p) => (
                <Fragment key={p.id}>
                  <tr className={open === p.id ? 'sel' : undefined} style={{ cursor: 'pointer' }} onClick={() => setOpen(open === p.id ? null : p.id)}>
                    <td>
                      <strong>{p.code}</strong> <span className="muted">{p.name}</span>
                      {p.status !== 'active' && <span className="o-chip"> closed</span>}
                    </td>
                    <td className="num">{p.orderValue != null ? m(p.orderValue) : '-'}</td>
                    <td className="num">{p.hours ? p.hours.toFixed(1) : '-'}</td>
                    <td className="num">{m(p.labour)}</td>
                    <td className="num">{m(p.purchase)}</td>
                    <td className="num">{m(p.material)}</td>
                    <td className="num">{m(p.managerCost)}</td>
                    <td className="num">{m(p.otherCost)}</td>
                    <td className="num">
                      <strong>{m(p.total)}</strong>
                    </td>
                    <td className={`num ${p.margin != null && p.margin < 0 ? 'bad' : ''}`}>
                      {p.margin != null ? (
                        <>
                          {m(p.margin)}
                          {p.orderValue ? <span className="faint"> ({Math.round((p.margin / p.orderValue) * 100)}%)</span> : null}
                        </>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td>{p.pending.length > 0 && <span className="o-chip hivis">{p.pending.length} pending</span>}</td>
                  </tr>
                  {open === p.id && (
                    <tr>
                      <td colSpan={11} style={{ background: 'var(--paper-2, #f6f8fb)' }}>
                        <div className="o-half" style={{ alignItems: 'start' }}>
                          <div>
                            <strong style={{ fontSize: 13 }}>Costs added by hand</strong>
                            {p.items.length === 0 ? (
                              <p className="faint" style={{ fontSize: 13 }}>
                                None yet.
                              </p>
                            ) : (
                              <table className="o-table" style={{ marginTop: 6 }}>
                                <tbody>
                                  {p.items.map((i) => (
                                    <tr key={i.id}>
                                      <td>
                                        <span className="o-chip steel">{i.kind === 'manager' ? 'Manager' : 'Other'}</span> {i.label}
                                      </td>
                                      <td className="num">{m(i.amount)}</td>
                                      <td style={{ width: 70 }}>
                                        <button type="button" className="o-btn small" disabled={busy} onClick={() => remove(i.id)}>
                                          Remove
                                        </button>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                            {p.overtimeHours > 0 && (
                              <p className="faint" style={{ fontSize: 12 }}>
                                {p.hours.toFixed(1)} h on locked timesheets, of which {p.overtimeHours.toFixed(1)} h overtime (priced at the overtime rate).
                              </p>
                            )}
                          </div>
                          <form
                            id={`add-${p.id}`}
                            onSubmit={(e) => {
                              e.preventDefault();
                              void add(p);
                            }}
                          >
                            <strong style={{ fontSize: 13 }}>Add a cost to {p.code}</strong>
                            <div className="o-row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 6, alignItems: 'end' }}>
                              <label className="o-field" style={{ margin: 0 }}>
                                Type
                                <select className="o-select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Kind })}>
                                  <option value="manager">Manager and engineer time</option>
                                  <option value="other">Other (transport, hire, overheads…)</option>
                                </select>
                              </label>
                              <label className="o-field" style={{ margin: 0, flex: 1, minWidth: 180 }}>
                                What for
                                <input className="o-input" value={form.label} maxLength={120} onChange={(e) => setForm({ ...form, label: e.target.value })} />
                              </label>
                              <label className="o-field" style={{ margin: 0 }}>
                                Amount ({report.currency})
                                <input
                                  className="o-input"
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  inputMode="decimal"
                                  style={{ width: 140 }}
                                  value={form.amount}
                                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                                />
                              </label>
                              <Button variant="primary" type="submit" disabled={busy || !form.label.trim() || !(Number(form.amount) > 0)}>
                                Add
                              </Button>
                            </div>
                          </form>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
            {report.projects.length > 1 && (
              <tfoot>
                <tr>
                  <th>Total</th>
                  <th className="num">{m(report.totals.orderValue)}</th>
                  <th className="num">{report.projects.reduce((t, p) => t + p.hours, 0).toFixed(1)}</th>
                  <th className="num">{m(report.totals.labour)}</th>
                  <th className="num">{m(report.totals.purchase)}</th>
                  <th className="num">{m(report.totals.material)}</th>
                  <th className="num">{m(report.totals.manager)}</th>
                  <th className="num">{m(report.totals.other)}</th>
                  <th className="num">{m(report.totals.total)}</th>
                  <th />
                  <th />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {report.unlinkedPurchase > 0 && (
          <p className="faint" style={{ fontSize: 12, padding: '0 16px 12px' }}>
            {m(report.unlinkedPurchase)} of purchase orders are not tied to a project (general stores) and are not in these totals.
          </p>
        )}
      </div>
    </>
  );
}
