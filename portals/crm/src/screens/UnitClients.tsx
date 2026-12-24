'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button, Chip, ConfirmDialog, EmptyState, Field } from '@orbit/ui';
import { askDiscountAction, bookAction, decideDiscountAction, holdUnitAction, releaseUnitAction, shareSheetAction, updateUnitAction } from '../actions';
import { costSheet, emi, isBoss, UNIT_LABEL, type UnitStatus } from '../config';
import type { UnitBoard } from '../server/units';
import { dateTime } from './format';
import { openLater } from './LeadClients';
import { useMarket } from './market';
import { useRun } from './useRun';

type Buyer = { id: string; name: string; phone: string };
type Unit = UnitBoard['units'][number];
const TONE = { available: 'ok', held: 'warn', booked: 'steel', blocked: 'grey' } as const;

export function UnitsView({ d, buyers, leadId, unitId, tz, company }: { d: UnitBoard; buyers: Buyer[]; leadId?: string; unitId?: string; tz: string; company: string }) {
  const { short } = useMarket();
  const [sel, setSel] = useState<string | null>(unitId ?? null);
  const [type, setType] = useState('');
  const [only, setOnly] = useState<UnitStatus | ''>('');
  if (!d.project) return <div className="o-panel"><EmptyState title="No projects yet">{d.me === 'admin' ? <Link href="/estatedesk/admin/projects">Add your first project</Link> : 'Your CRM admin adds the projects and units.'}</EmptyState></div>;
  const types = [...new Set(d.units.map((u) => u.type))].sort();
  const towers = [...new Set(d.units.map((u) => u.tower))];
  const unit = d.units.find((u) => u.id === sel) ?? null;
  const n = (s: UnitStatus) => d.units.filter((u) => u.status === s).length;
  return (
    <>
      <div className="crm-legend" role="group" aria-label="Show">
        {(Object.keys(UNIT_LABEL) as UnitStatus[]).map((s) => <button key={s} type="button" aria-pressed={only === s} className={s} onClick={() => setOnly(only === s ? '' : s)}><i />{UNIT_LABEL[s]} <strong>{n(s)}</strong></button>)}
        {types.length > 1 && <select className="o-select" aria-label="Unit type" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{types.map((t) => <option key={t}>{t}</option>)}</select>}
      </div>
      <div className={`crm-units${unit ? ' open' : ''}`}>
        <div className="crm-towers">
          {!d.units.length && <div className="o-panel"><EmptyState title="No units in this project yet" /></div>}
          {towers.map((t) => {
            const mine = d.units.filter((u) => u.tower === t);
            return (
              <section key={t} className="o-panel crm-tower"><h2>Tower {t}</h2>
                <div className="o-scroll">{[...new Set(mine.map((u) => u.floor))].map((f) => (
                  <div key={f} className="crm-floor"><span>{f}</span>
                    {mine.filter((u) => u.floor === f).map((u) => <button key={u.id} type="button" className={`crm-unit ${u.status}${sel === u.id ? ' on' : ''}${(type && u.type !== type) || (only && u.status !== only) ? ' dim' : ''}`} aria-label={`${u.unitNo}, ${u.type}, ${UNIT_LABEL[u.status]}, ${short(u.list)}`} onClick={() => setSel(u.id)}><strong>{u.unitNo}</strong><span>{u.type}</span><em>{short(u.list)}</em></button>)}
                  </div>))}
                </div>
              </section>
            );
          })}
        </div>
        {unit && <UnitPanel key={unit.id} d={d} u={unit} buyers={buyers} leadId={leadId} tz={tz} company={company} onClose={() => setSel(null)} />}
      </div>
    </>
  );
}

function UnitPanel({ d, u, buyers, leadId, tz, company, onClose }: { d: UnitBoard; u: Unit; buyers: Buyer[]; leadId?: string; tz: string; company: string; onClose: () => void }) {
  const { symbol } = useMarket();
  const { inr, count, tax, duty } = useMarket();
  const { busy, run, router } = useRun();
  // On a phone the sheet opens above the towers: bring it into view.
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (window.innerWidth <= 1100) box.current?.scrollIntoView({ block: 'start' }); }, []);
  const boss = isBoss(d.me);
  const sells = boss || d.me === 'exec';
  const [buyer, setBuyer] = useState(u.leadId ?? leadId ?? '');
  const [parking, setParking] = useState(1);
  const [discount, setDiscount] = useState(0);
  const [loan, setLoan] = useState({ pct: 80, rate: 8.5, years: 20 });
  const [ask, setAsk] = useState<'book' | 'discount' | 'edit' | null>(null);
  const [reason, setReason] = useState('');
  const [form, setForm] = useState({ type: u.type, area: String(u.area), facing: u.facing ?? '', price: u.price ? String(u.price) : '', blocked: u.status === 'blocked' });
  const p = d.project!;
  const c = costSheet(u, p, d.rates, { parking, discountPct: discount });
  const allowed = boss || discount <= d.discountLimit || (d.approved ?? []).some((a) => a.unitId === u.id && a.leadId === buyer && a.pct >= discount);
  const sheet = { unitId: u.id, leadId: buyer, parking, discountPct: discount };
  const usable = u.status === 'available' || (u.status === 'held' && !!u.leadId);
  const who = buyers.find((b) => b.id === buyer)?.name ?? (buyer === u.leadId ? u.buyer : null);
  const line = (l: string, v: number, minus = false) => (v || l === 'Unit price') && <div><dt>{l}</dt><dd>{minus ? '−' : ''}{inr(v)}</dd></div>;
  return (
    <aside ref={box} className="o-panel crm-sheet crm-print" aria-label={`Unit ${u.unitNo}`}>
      <div className="o-panel-head"><div><h2>{u.unitNo}</h2><p>{u.type}, {count(u.area)} sq ft, floor {u.floor}{u.facing ? `, ${u.facing} facing` : ''}</p></div><button className="crm-close noprint" aria-label="Close" onClick={onClose}>×</button></div>
      <p className="crm-only-print"><strong>{company}</strong><br />{p.name}{p.location ? `, ${p.location}` : ''}{p.reraNo ? `. RERA ${p.reraNo}` : ''}{who ? <><br />Prepared for {who}</> : null}</p>
      <div className="noprint"><Chip tone={TONE[u.status]}>{UNIT_LABEL[u.status]}</Chip> {u.buyer && <span className="muted">{u.leadId ? <Link href={`/estatedesk/leads/view?id=${u.leadId}`}>{u.buyer}</Link> : u.buyer}{u.holdUntil ? `, until ${dateTime(u.holdUntil, tz)}` : ''}</span>}</div>

      {u.status !== 'blocked' && (
        <>
          {sells && usable && <div className="noprint"><Field label="Buyer"><select className="o-select" value={buyer} disabled={u.status === 'held'} onChange={(e) => setBuyer(e.target.value)}><option value="">Choose the buyer</option>{u.leadId && !buyers.some((b) => b.id === u.leadId) && <option value={u.leadId}>{u.buyer}</option>}{buyers.map((b) => <option key={b.id} value={b.id}>{b.name}, {b.phone}</option>)}</select></Field></div>}
          <div className="crm-form noprint">
            <Field label="Parking spaces"><input className="o-input" type="number" min={0} max={10} value={parking} onChange={(e) => setParking(Math.max(0, Math.min(10, Math.floor(Number(e.target.value) || 0))))} /></Field>
            <Field label="Discount %"><input className="o-input" type="number" min={0} max={25} step={0.5} value={discount} onChange={(e) => setDiscount(Math.max(0, Math.min(25, Number(e.target.value) || 0)))} /></Field>
          </div>
          <dl className="crm-sum">
            {line('Unit price', c.list)}{line(`Discount ${discount}%`, c.discount, true)}{line(`Parking (${parking})`, c.parking)}{line('Amenities', c.amenities)}
            <div className="sub"><dt>Agreement value</dt><dd>{inr(c.agreement)}</dd></div>
            {line(`${tax} ${d.rates.gstPct}%`, c.gst)}{line(`${duty} ${d.rates.stampPct}%`, c.stamp)}{line(`Registration ${d.rates.regPct}%`, c.registration)}
            <div className="total"><dt>Total</dt><dd>{inr(c.total)}</dd></div>
          </dl>
          <details className="crm-emi"><summary>Home loan: {inr(emi((c.agreement * loan.pct) / 100, loan.rate, loan.years))} a month</summary>
            <div className="crm-form noprint">
              {([['pct', 'Loan %', 90, 5], ['rate', 'Interest %', 20, 0.05], ['years', 'Years', 30, 1]] as const).map(([k, l, max, step]) => <Field key={k} label={l}><input className="o-input" type="number" min={0} max={max} step={step} value={loan[k]} onChange={(e) => setLoan({ ...loan, [k]: Math.max(0, Math.min(max, Number(e.target.value) || 0)) })} /></Field>)}
            </div>
          </details>
          <p className="faint">Indicative price. Taxes and duties are as applicable on the day.</p>
        </>
      )}

      <div className="crm-acts noprint">
        {sells && !allowed && <><p className="crm-late">You can offer up to {d.discountLimit}% yourself.</p><Button variant="primary" disabled={!buyer || busy} onClick={() => setAsk('discount')}>Ask manager for {discount}%</Button></>}
        {sells && u.status === 'available' && <Button variant={boss ? undefined : 'primary'} disabled={!buyer || busy} onClick={() => void run(() => holdUnitAction({ unitId: u.id, leadId: buyer }), `${u.unitNo} held for ${d.holdHours} hours`)}>Hold for {d.holdHours} hours</Button>}
        {boss && usable && <Button variant="primary" disabled={!buyer || busy} onClick={() => setAsk('book')}>Book this unit</Button>}
        {sells && usable && allowed && <Button className="crm-wa" disabled={!buyer || busy} onClick={async () => { const go = openLater(); go((await run(() => shareSheetAction(sheet)))?.url); }}>Send price on WhatsApp</Button>}
        {u.status !== 'blocked' && <Button onClick={() => window.print()}>Print or save as PDF</Button>}
        {sells && u.status === 'held' && u.leadId && <Button disabled={busy} onClick={() => void run(() => releaseUnitAction({ unitId: u.id }), 'Hold released')}>Release hold</Button>}
        {boss && u.status !== 'booked' && <Button onClick={() => setAsk('edit')}>Edit unit</Button>}
        {sells && usable && !buyer && <p className="muted">Choose the buyer to hold, book or send the price.</p>}
      </div>

      <ConfirmDialog open={ask === 'book'} title={`Book ${u.unitNo} for ${who ?? 'this buyer'}?`} confirmLabel="Book unit" variant="ok" confirmDisabled={busy} onCancel={() => setAsk(null)} onConfirm={async () => { const r = await run(() => bookAction(sheet), `${u.unitNo} booked`); if (r) router.push(`/estatedesk/bookings/view?id=${r.id}`); }}>
        <p>The price is fixed at <strong>{inr(c.agreement)}</strong>{c.gst > 0 && <> plus {inr(c.gst)} {tax}</>}{discount ? `, with ${discount}% discount` : ''}. The payment stages are made and the first invoice is raised.</p>
      </ConfirmDialog>
      <ConfirmDialog open={ask === 'discount'} title={`Ask for ${discount}% discount`} confirmLabel="Send request" confirmDisabled={busy} onCancel={() => setAsk(null)} onConfirm={async () => { if (await run(() => askDiscountAction({ ...sheet, reason }), 'Request sent to your manager')) setAsk(null); }}>
        <Field label="Why does the buyer need it?"><textarea className="o-input" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={ask === 'edit'} title={`Edit ${u.unitNo}`} confirmLabel="Save" confirmDisabled={busy} onCancel={() => setAsk(null)} onConfirm={async () => { if (await run(() => updateUnitAction({ ...form, id: u.id, price: form.price || null }), 'Saved')) setAsk(null); }}>
        <div className="crm-form">
          <Field label="Type"><input className="o-input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} /></Field><Field label="Area (sq ft)"><input className="o-input" type="number" value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} /></Field>
          <Field label="Facing"><input className="o-input" value={form.facing} onChange={(e) => setForm({ ...form, facing: e.target.value })} /></Field><Field label={`Fixed price (${symbol})`} help="Empty: worked out from the project rate"><input className="o-input" type="number" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></Field>
          <label className="o-row"><input type="checkbox" className="o-check" checked={form.blocked} onChange={(e) => setForm({ ...form, blocked: e.target.checked })} /> Not for sale</label>
        </div>
      </ConfirmDialog>
    </aside>
  );
}

export function DecideButtons({ id }: { id: string }) {
  const { busy, run } = useRun();
  return <div className="o-row"><Button size="small" variant="ok" disabled={busy} onClick={() => void run(() => decideDiscountAction({ id, approve: true }), 'Approved')}>Approve</Button><Button size="small" disabled={busy} onClick={() => void run(() => decideDiscountAction({ id, approve: false }), 'Not approved')}>Reject</Button></div>;
}
