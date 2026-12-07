'use client';
import Link from 'next/link';
import { useState } from 'react';
import { addProcessCommentAction, setHoldAction } from '@orbit/core/holds-actions';
import { Button, Chip, HoldBanner, ProcessControl, TopBar } from '@orbit/ui';
import { fmtDate, fmtQty, OP_STATUS, pct, SHIFTS, WO_FLOW, WO_STATUS } from '../config';
import { cancelWorkOrderAction, decideReleaseAction, dispatchAction, finalReworkDoneAction, issueMaterialsAction, issueToFloorAction, reportOutputAction, submitForReleaseAction } from '../actions';
import type { WoDetail } from '../server';
import { DrawingsPanel } from './Drawings';
import { PriorityChip, Progress, StatusChip } from './ui';
import { useRun } from './useRun';
import type { StoreItem } from '@orbit/core/stock-bridge';
import { WoMaterialRequests } from './MaterialsClient';
import { SupplyPanel, WoSummary } from './Summary';

/** One work order: plan, materials, operations with progress, QC, NCRs, history and the next step for each role. */
export function WorkOrderView({ d, stockItems = [] }: { d: WoDetail; stockItems?: StoreItem[] }) {
  const w = d.wo;
  // Without the Quality portal there is no QC stage on the track.
  const flow = WO_FLOW.filter((s) => d.qcOn || s !== 'final_qc' || w.status === 'final_qc');
  const at = flow.indexOf(w.status);
  /** The production store keeper's view: header, materials, requests and the next step only. */
  const store = d.storeView;
  return (
    <>
      <TopBar crumbs={['Production', 'Work orders', w.number]} />
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <div className="o-row" style={{ flexWrap: 'wrap' }}>
              <h1>
                {w.number} {w.title}
              </h1>
              <StatusChip status={w.status} />
              <PriorityChip priority={w.priority} />
              {w.late && <Chip tone="bad">Late</Chip>}
              {w.status === 'in_progress' && w.returnedNote && <Chip tone="bad">QC failed: rework</Chip>}
            </div>
            <p>
              {d.trade.name} · {fmtQty(w.qty)} {w.unit}
              {w.customer ? ` · ${w.customer}` : ''}
              {w.salesOrder ? ` · from ${w.salesOrder}` : ''} · due {fmtDate(w.due)} · planned by {w.createdByName || '-'}
              {w.releasedByName ? ` · released by ${w.releasedByName}` : ''}
            </p>
          </div>
          {d.can.edit && (
            <Link className="o-btn" href={`/production/edit?id=${w.id}`}>
              Edit plan
            </Link>
          )}
        </div>

        {w.status !== 'cancelled' && (
          <ol className="p-track" aria-label="Stages">
            {flow.map((s, i) => (
              <li key={s} className={i < at ? 'done' : i === at ? 'now' : ''}>
                {WO_STATUS[s].label}
              </li>
            ))}
          </ol>
        )}

        {w.status === 'draft' && w.returnedNote && (
          <div className="o-panel" style={{ borderLeft: '4px solid var(--hivis, #d97706)' }}>
            <strong>Sent back by the production manager</strong>
            <p style={{ margin: '6px 0 0' }}>“{w.returnedNote}”</p>
          </div>
        )}

        <HoldBanner thread={d.control} />
        {w.status !== 'cancelled' && !store && <WoSummary d={d} />}
        {/* The store keeper's page is one column, so the materials table has room. */}
        <div className={store ? 'o-stack' : 'o-cols-wide'}>
          <div className="o-stack">
            {!store && <OperationsPanel d={d} />}
            {d.can.report && <ReportPanel d={d} />}
            <MaterialsPanel d={d} />
            <SupplyPanel supply={d.supply} purchaseUsed={d.purchaseUsed} plain={!d.seeFlow} />
            {/* The list is in the panel above; this keeps the "Request material" form. */}
            <WoMaterialRequests workOrderId={w.id} materials={d.materials} mrs={d.supply.length ? [] : d.mrs} canRequest={d.can.requestMaterial} stockItems={stockItems} plain={!d.seeFlow} />
            {!store && <DrawingsPanel workOrderId={w.id} docs={d.drawings} customerDocs={d.customerDocs} canEdit={d.can.drawings} />}
            {!store && d.reports.length > 0 && (
              <div className="o-panel flush">
                <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
                  <h2>Production reports</h2>
                </div>
                <div className="o-scroll">
                  <table className="o-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Operation</th>
                        <th className="num">Qty</th>
                        <th className="num">Hours</th>
                        <th className="num">People</th>
                        <th>Shift</th>
                        <th>Remarks</th>
                        <th>By</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.reports.map((r) => (
                        <tr key={r.id}>
                          <td>{fmtDate(r.day)}</td>
                          <td>{r.operation}</td>
                          <td className="num">{fmtQty(r.qty)}</td>
                          <td className="num">{r.hours || '-'}</td>
                          <td className="num">{r.workers || '-'}</td>
                          <td>{r.shift ?? '-'}</td>
                          <td className="muted">{r.remarks ?? ''}</td>
                          <td className="muted">{r.by}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {!store && (
              <div className="o-panel">
                <h2>History</h2>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {d.events.map((x) => (
                    <li key={x.id} style={{ fontSize: 13 }}>
                      {x.text}
                      <div className="faint" style={{ fontSize: 11 }}>
                        {x.by || 'SteelConnect360'} · {new Date(x.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div className="o-stack">
            <NextStep d={d} />
            {!store && <ProcessControl thread={d.control} setHold={setHoldAction} comment={addProcessCommentAction} />}
            {!store && <QcPanel d={d} />}
            {!store && (
              <div className="o-panel">
                <h2>{d.trade.name} form</h2>
                <div className="p-dl" style={{ fontSize: 13 }}>
                  {d.trade.fields.map((f) => (
                    <div key={f.id}>
                      <span>{f.label}</span>
                      <strong>
                        {(w.fields as Record<string, string>)[f.id] || '-'}
                        {(w.fields as Record<string, string>)[f.id] && f.unit ? ` ${f.unit}` : ''}
                      </strong>
                    </div>
                  ))}
                </div>
                {w.notes && <p style={{ fontSize: 13, whiteSpace: 'pre-wrap', margin: '12px 0 0' }}>{w.notes}</p>}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function OperationsPanel({ d }: { d: WoDetail }) {
  const w = d.wo;
  return (
    <div className="o-panel flush">
      <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
        <h2>Operations</h2>
        <span className="muted" style={{ fontSize: 12 }}>
          {d.ops.filter((o) => o.status === 'done').length} of {d.ops.length} done
        </span>
      </div>
      <table className="o-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Operation</th>
            <th>Status</th>
            <th>Progress</th>
            <th className="num">Done</th>
            <th className="num">Hours</th>
          </tr>
        </thead>
        <tbody>
          {d.ops.map((o, i) => (
            <tr key={o.id}>
              <td className="faint">{i + 1}</td>
              <td>
                {o.name}
              </td>
              <td>
                <Chip tone={OP_STATUS[o.status].tone}>{OP_STATUS[o.status].label}</Chip>
              </td>
              <td style={{ width: 180 }}>
                <Progress value={pct(o.doneQty, w.qty)} tone={o.status === 'rework' ? 'bad' : undefined} />
              </td>
              <td className="num">
                {fmtQty(o.doneQty)} / {fmtQty(w.qty)} {w.unit}
              </td>
              <td className="num">{o.hours || '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReportPanel({ d }: { d: WoDetail }) {
  const { busy, run } = useRun();
  const open = d.ops.filter((o) => o.status === 'pending' || o.status === 'running');
  const [f, setF] = useState({ operationId: open[0]?.id ?? '', day: new Date().toISOString().slice(0, 10), qty: '', hours: '', workers: '', shift: SHIFTS[0], remarks: '' });
  if (!open.length) return null;
  return (
    <div className="o-panel">
      <h2>Report today’s output</h2>
      <div className="o-form-row">
        <label className="o-field" style={{ flex: '2 1 200px' }}>
          Operation
          <select className="o-select" value={f.operationId} onChange={(e) => setF({ ...f, operationId: e.target.value })}>
            {open.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({fmtQty(o.doneQty)} / {fmtQty(d.wo.qty)} done)
              </option>
            ))}
          </select>
        </label>
        <label className="o-field">
          Date
          <input className="o-input" type="date" value={f.day} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setF({ ...f, day: e.target.value })} />
        </label>
        <label className="o-field">
          Qty done ({d.wo.unit})
          <input className="o-input" type="number" min={0} step="any" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />
        </label>
        <label className="o-field">
          Hours
          <input className="o-input" type="number" min={0} step="0.5" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} />
        </label>
        <label className="o-field">
          People
          <input className="o-input" type="number" min={0} value={f.workers} onChange={(e) => setF({ ...f, workers: e.target.value })} />
        </label>
        <label className="o-field">
          Shift
          <select className="o-select" value={f.shift} onChange={(e) => setF({ ...f, shift: e.target.value })}>
            {SHIFTS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="o-row" style={{ marginTop: 10, alignItems: 'flex-end' }}>
        <label className="o-field" style={{ flex: 1 }}>
          Remarks (breakdown, delay, material shortage…)
          <input className="o-input" value={f.remarks} maxLength={1000} onChange={(e) => setF({ ...f, remarks: e.target.value })} />
        </label>
        <Button
          variant="primary"
          disabled={busy || !f.operationId}
          onClick={async () =>
            (await run(
              () => reportOutputAction({ workOrderId: d.wo.id, operationId: f.operationId, day: f.day, qty: Number(f.qty) || 0, hours: Number(f.hours) || 0, workers: Number(f.workers) || 0, shift: f.shift, remarks: f.remarks }),
              'Output recorded.',
            )) && setF({ ...f, qty: '', hours: '', workers: '', remarks: '' })
          }
        >
          Save report
        </Button>
      </div>
    </div>
  );
}

/** Money in the cost currency, for the manager / GM cost columns. */
const money = (n: number, currency: string | null) => `${currency ?? ''} ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`.trim();

/**
 * Materials on the work order. The store keeper enters what the floor needs and presses "Issue to
 * floor": what the production store has is issued, and the shortfall becomes a material request
 * sent on for purchase automatically. "Return to store" books material back (negative issue).
 */
function MaterialsPanel({ d }: { d: WoDetail }) {
  const { busy, run } = useRun();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<'issue' | 'return'>('issue');
  const [last, setLast] = useState<{ issued: string[]; shortfall: string[]; request: { id: string; number: string } | null } | null>(null);
  if (!d.materials.length) return null;
  const stockOf = (id: string) => d.matStock[id] ?? { inStock: 0, asked: 0, unitCost: null };
  const balance = (m: WoDetail['materials'][number]) => Math.max(0, Math.round((m.qty - m.issuedQty - stockOf(m.id).asked) * 1000) / 1000);
  const split = (m: WoDetail['materials'][number], q: number) => {
    const now = Math.min(q, Math.max(0, stockOf(m.id).inStock));
    return { now, buy: Math.max(0, Math.round((q - now) * 1000) / 1000) };
  };
  const want = d.materials.map((m) => ({ m, q: Number(qty[m.id]) || 0 })).filter((x) => x.q > 0);
  const toBuy = mode === 'issue' ? want.filter(({ m, q }) => split(m, q).buy > 0) : [];
  const issuedValue = d.seeCost ? d.materials.reduce((t, m) => t + m.issuedQty * (stockOf(m.id).unitCost ?? 0), 0) : 0;
  const unpriced = d.seeCost && d.materials.some((m) => m.issuedQty > 0 && stockOf(m.id).unitCost == null);
  const fmt = (l: { item: string; qty: number; unit: string }) => `${l.item} ${fmtQty(l.qty)} ${l.unit}`;

  async function issue() {
    const res = await run(() => issueToFloorAction({ workOrderId: d.wo.id, lines: want.map(({ m, q }) => ({ materialId: m.id, qty: q })), note }));
    if (!res) return;
    setLast({ issued: res.issued.map(fmt), shortfall: res.shortfall.map(fmt), request: res.request ? { id: res.request.id, number: res.request.number } : null });
    setQty({});
    setNote('');
  }
  async function giveBack() {
    const lines = want.map(({ m, q }) => ({ materialId: m.id, qty: -q }));
    if (await run(() => issueMaterialsAction({ workOrderId: d.wo.id, lines, note }), 'Material returned to the production store.')) {
      setQty({});
      setNote('');
    }
  }

  return (
    <div className="o-panel flush">
      <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
        <h2>Materials</h2>
        <span className="muted" style={{ fontSize: 12 }}>
          {d.materials.filter((m) => m.issuedQty >= m.qty - 1e-9).length} of {d.materials.length} fully issued
          {d.seeCost && issuedValue > 0 ? ` · issued value ${money(issuedValue, d.currency)}` : ''}
        </span>
      </div>
      <div className="o-scroll">
        <table className="o-table">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Planned</th>
              <th className="num">Issued</th>
              <th className="num">In store</th>
              {d.seeCost && <th className="num">Issued value</th>}
              <th>Status</th>
              {d.can.issue && <th className="num">{mode === 'issue' ? 'Need now' : 'Return'}</th>}
            </tr>
          </thead>
          <tbody>
            {d.materials.map((m) => {
              const s = stockOf(m.id);
              const q = Number(qty[m.id]) || 0;
              const sp = split(m, q);
              return (
                <tr key={m.id}>
                  <td style={{ minWidth: 140 }}>{m.item}</td>
                  <td className="num">
                    {fmtQty(m.qty)} {m.unit}
                  </td>
                  <td className="num">{fmtQty(m.issuedQty)}</td>
                  <td className="num">{fmtQty(s.inStock)}</td>
                  {d.seeCost && (
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>
                      {s.unitCost == null ? (
                        <span className="faint">Cost not set</span>
                      ) : (
                        <>
                          {money(m.issuedQty * s.unitCost, d.currency)}
                          <div className="faint" style={{ fontSize: 11 }}>
                            {money(s.unitCost, d.currency)} / {m.unit}
                          </div>
                        </>
                      )}
                    </td>
                  )}
                  <td>
                    {m.issuedQty >= m.qty - 1e-9 ? (
                      <Chip tone="ok">Issued</Chip>
                    ) : s.asked > 0 ? (
                      <Chip tone="steel">{fmtQty(s.asked)} requested</Chip>
                    ) : m.issuedQty > 0 ? (
                      <Chip tone="warn">Part issued</Chip>
                    ) : (
                      <Chip tone="grey">To issue</Chip>
                    )}
                  </td>
                  {d.can.issue && (
                    <td className="num" style={{ width: 150 }}>
                      <input
                        className="o-input num"
                        type="number"
                        min={0}
                        step="any"
                        value={qty[m.id] ?? ''}
                        placeholder={mode === 'issue' ? String(balance(m)) : '0'}
                        onChange={(e) => setQty({ ...qty, [m.id]: e.target.value })}
                        aria-label={`${mode === 'issue' ? 'Issue' : 'Return'} ${m.item}`}
                      />
                      {mode === 'issue' && q > 0 && (
                        <div className="faint" style={{ fontSize: 11, marginTop: 4, whiteSpace: 'nowrap' }}>
                          {sp.now > 0 ? `${fmtQty(sp.now)} from store` : 'None in store'}
                          {sp.buy > 0 ? ` · ${fmtQty(sp.buy)} to purchase` : ''}
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {unpriced && (
        <p className="faint" style={{ fontSize: 12, margin: 0, padding: '8px 16px' }}>
          Some issued items have no cost yet. Set it in Production stock so the project cost report includes them.
        </p>
      )}
      {d.can.issue && (
        <div className="o-stack" style={{ gap: 10, padding: 12, borderTop: '1px solid var(--line)' }}>
          {toBuy.length > 0 && (
            <div className="o-panel" style={{ margin: 0, padding: '10px 12px', borderLeft: '4px solid var(--hivis, #d97706)' }}>
              <strong style={{ fontSize: 13 }}>Shortfall goes to purchase</strong>
              <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
                The production store does not have all of it. What is in store is issued now, and a purchase request for{' '}
                {toBuy.map(({ m, q }) => `${m.item} ${fmtQty(split(m, q).buy)} ${m.unit}`).join(', ')} is raised in the same step.
              </p>
            </div>
          )}
          <div className="o-row" style={{ alignItems: 'flex-end', flexWrap: 'wrap', gap: 8 }}>
            <label className="o-field" style={{ flex: 1, minWidth: 220 }}>
              {mode === 'issue' ? 'Issue note (slip number, heat number…)' : 'Why it comes back'}
              <input className="o-input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </label>
            {mode === 'issue' && (
              <Button size="small" onClick={() => setQty(Object.fromEntries(d.materials.map((m) => [m.id, balance(m) > 0 ? String(balance(m)) : ''])))}>
                Fill balance
              </Button>
            )}
            {mode === 'issue' ? (
              <Button variant="primary" disabled={busy || !want.length} onClick={issue}>
                {toBuy.length ? 'Issue to floor and request shortfall' : 'Issue to floor'}
              </Button>
            ) : (
              <Button variant="primary" disabled={busy || !want.length} onClick={giveBack}>
                Return to store
              </Button>
            )}
          </div>
          <button
            type="button"
            style={{ alignSelf: 'flex-start', fontSize: 12, background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'var(--ink-2)', textDecoration: 'underline' }}
            onClick={() => {
              setMode(mode === 'issue' ? 'return' : 'issue');
              setQty({});
            }}
          >
            {mode === 'issue' ? 'Return material to the store instead' : 'Back to issuing'}
          </button>
          {last && (
            <div className="o-panel" style={{ margin: 0, padding: '10px 12px', borderLeft: '4px solid var(--ok)' }} role="status">
              <strong style={{ fontSize: 13 }}>Issue recorded</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
                {last.issued.length > 0 && <li>Issued from the production store: {last.issued.join(', ')}</li>}
                {last.request && (
                  <li>
                    Purchase request{' '}
                    <Link href={`/production/mr?id=${last.request.id}`}>
                      <strong>{last.request.number}</strong>
                    </Link>{' '}
                    raised for the shortfall: {last.shortfall.join(', ')}
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NextStep({ d }: { d: WoDetail }) {
  const { busy, run } = useRun();
  const w = d.wo;
  const c = d.can;
  const [note, setNote] = useState('');
  const [ref, setRef] = useState('');
  const [reason, setReason] = useState('');
  const finalRework = c.reworkDone;
  const waitingFor: Record<string, string> = {
    draft: 'The production engineer is planning it.',
    pending_release: `Waiting for the ${(d.releaseTurn ?? 'production manager').toLowerCase()} to release it.`,
    released: 'Released. The store issues materials; the supervisor reports output.',
    in_progress: w.returnedNote ? 'QC failed it. The floor is correcting it.' : 'In production on the shop floor.',
    final_qc: 'All operations done. With QC in the Quality portal.',
    completed: d.qc ? 'QC passed. Waiting for the store to dispatch.' : 'All operations done. Waiting for the store to dispatch.',
    dispatched: `Dispatched${w.dispatchedAt ? ` on ${fmtDate(new Date(w.dispatchedAt).toISOString())}` : ''}.`,
    cancelled: 'Cancelled.',
  };
  return (
    <div className="o-panel">
      <h2>Next step</h2>
      <div className="o-stack" style={{ gap: 8 }}>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>
          {waitingFor[w.status]}
        </p>
        {c.submit && (
          <Button variant="primary" disabled={busy} onClick={() => run(() => submitForReleaseAction({ id: w.id }), d.cfg.requireRelease ? 'Sent for release.' : 'Released.')}>
            {d.cfg.requireRelease ? 'Send for release' : 'Release to shop floor'}
          </Button>
        )}
        {c.release && (
          <>
            <label className="o-field">
              Note (required to send back)
              <textarea className="o-textarea" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div className="o-row">
              <Button variant="ok" disabled={busy} onClick={() => run(() => decideReleaseAction({ id: w.id, release: true, note }), d.releaseNext ? `Approved. Sent to the ${d.releaseNext.toLowerCase()}.` : 'Released to the shop floor.')}>
                Release
              </Button>
              <Button variant="danger" disabled={busy || !note.trim()} onClick={() => run(() => decideReleaseAction({ id: w.id, release: false, note }), 'Sent back to the engineer.')}>
                Send back
              </Button>
            </div>
          </>
        )}
        {finalRework && (
          <>
            <label className="o-field">
              What was corrected?
              <input className="o-input" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
            </label>
            <Button variant="primary" disabled={busy || note.trim().length < 3} onClick={() => run(() => finalReworkDoneAction({ workOrderId: w.id, remarks: note }), 'Sent to QC again.')}>
              Rework done: send to QC
            </Button>
          </>
        )}
        {c.dispatch && (
          <>
            <label className="o-field">
              Delivery note / vehicle number
              <input className="o-input" value={ref} maxLength={200} placeholder="DC-1042, KL-07-AB-1234" onChange={(e) => setRef(e.target.value)} />
            </label>
            <Button variant="primary" disabled={busy || ref.trim().length < 2} onClick={() => run(() => dispatchAction({ workOrderId: w.id, reference: ref }), 'Dispatched.')}>
              Dispatch
            </Button>
          </>
        )}
        {c.cancel && (
          <details>
            <summary className="muted" style={{ fontSize: 12, cursor: 'pointer' }}>
              Cancel work order
            </summary>
            <div className="o-row" style={{ marginTop: 6 }}>
              <input className="o-input" value={reason} maxLength={500} placeholder="Reason" onChange={(e) => setReason(e.target.value)} />
              <Button variant="danger" size="small" disabled={busy || reason.trim().length < 3} onClick={() => confirm('Cancel this work order?') && run(() => cancelWorkOrderAction({ id: w.id, reason }), 'Cancelled.')}>
                Cancel
              </Button>
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

/** Where the work order is with QC (Quality portal): report number, status and the result. */
function QcPanel({ d }: { d: WoDetail }) {
  const q = d.qc;
  const w = d.wo;
  if (!q && w.status !== 'final_qc') return null;
  return (
    <div className="o-panel">
      <h2>Quality inspection</h2>
      {q ? (
        <div className="o-stack" style={{ gap: 6, fontSize: 13 }}>
          <div className="o-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <strong>
              {q.number}
              {q.round > 1 ? ` (round ${q.round})` : ''}
            </strong>
            {q.status === 'pending' ? <Chip tone="hivis">With QC engineer</Chip> : q.status === 'submitted' ? <Chip tone="warn">With QC manager</Chip> : q.result === 'pass' ? <Chip tone="ok">QC passed</Chip> : <Chip tone="bad">QC failed</Chip>}
          </div>
          {q.status === 'approved' && q.result === 'fail' && q.ncr && (
            <p style={{ margin: 0 }}>
              <strong>Non-conformance:</strong> {q.ncr}
            </p>
          )}
          {q.status === 'approved' && q.remarks && <p className="muted" style={{ margin: 0 }}>{q.remarks}</p>}
          {q.approvedAt && <span className="faint" style={{ fontSize: 11 }}>Final approval {fmtDate(q.approvedAt)}</span>}
        </div>
      ) : (
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>Waiting for QC.</p>
      )}
    </div>
  );
}
