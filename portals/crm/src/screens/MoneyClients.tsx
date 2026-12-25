'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Chip, ConfirmDialog, Field } from '@orbit/ui';
import { cancelBookingAction, raiseInvoiceAction, receiveAction } from '../actions';
import { isBoss } from '../config';
import type { BookingDetail, PayState } from '../server/bookings';
import { day, plus } from './format';
import { useMarket } from './market';
import { useRun } from './useRun';

const PAY: Record<PayState, { label: string; tone: 'grey' | 'steel' | 'bad' | 'warn' | 'ok' }> = { planned: { label: 'Not raised', tone: 'grey' }, due: { label: 'Due', tone: 'steel' }, overdue: { label: 'Overdue', tone: 'bad' }, part: { label: 'Part paid', tone: 'warn' }, paid: { label: 'Paid', tone: 'ok' } };
type Stage = BookingDetail['booking']['stages'][number];

export function StagesTable({ d, today }: { d: BookingDetail; today: string }) {
  const { inr, tax, symbol, payModes, payRef } = useMarket();
  const { busy, run } = useRun();
  const [raise, setRaise] = useState<Stage | null>(null);
  const [pay, setPay] = useState<Stage | null>(null);
  const [due, setDue] = useState(plus(today, 15));
  const [form, setForm] = useState({ amount: '', mode: payModes[0], reference: '', receivedOn: today });
  const live = d.booking.status === 'active';
  return (
    <div className="o-panel flush"><div className="o-scroll">
      <table className="o-table">
        <thead><tr><th>Stage</th><th className="num">Share</th><th className="num">Amount with {tax}</th><th className="num">Received</th><th>Status</th><th>Invoice</th><th /></tr></thead>
        <tbody>{d.booking.stages.map((s) => (
          <tr key={s.id}><td><strong>{s.name}</strong></td><td className="num">{s.pct}%</td><td className="num nw">{inr(s.amount)}</td><td className="num nw">{s.paid ? inr(s.paid) : '–'}</td><td><Chip tone={PAY[s.state].tone}>{PAY[s.state].label}</Chip>{s.dueOn && s.state !== 'paid' && <div className="sub">by {day(s.dueOn)}</div>}</td>
            <td className="nw">{s.invoiceNo ? <Link href={`/estatedesk/bookings/invoice?booking=${d.booking.id}&stage=${s.id}`}>{s.invoiceNo}</Link> : '–'}</td>
            <td className="nw">{live && d.canBill && !s.invoiceNo && <Button size="small" onClick={() => setRaise(s)}>Raise invoice</Button>}{live && d.canBill && s.invoiceNo && s.left > 0 && <Button size="small" variant="primary" onClick={() => (setForm({ ...form, amount: String(s.left), reference: '' }), setPay(s))}>Add payment</Button>}</td></tr>
        ))}</tbody>
      </table></div>
      <ConfirmDialog open={!!raise} title={`Invoice for ${raise?.name ?? ''}`} confirmLabel="Raise invoice" confirmDisabled={busy} onCancel={() => setRaise(null)} onConfirm={async () => { if (await run(() => raiseInvoiceAction({ id: raise!.id, dueOn: due }), 'Invoice raised')) setRaise(null); }}>
        <p>{raise ? inr(raise.amount) : ''} including {tax}.</p><Field label="Pay by"><input className="o-input" type="date" min={today} value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={!!pay} title={`Payment for ${pay?.invoiceNo ?? ''}`} confirmLabel="Save payment" variant="ok" confirmDisabled={busy} onCancel={() => setPay(null)} onConfirm={async () => { if (await run(() => receiveAction({ ...form, milestoneId: pay!.id }), 'Payment saved')) setPay(null); }}>
        <div className="crm-form"><Field label={`Amount (${symbol})`}><input className="o-input" type="number" min={1} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field><Field label="Received on"><input className="o-input" type="date" max={today} value={form.receivedOn} onChange={(e) => setForm({ ...form, receivedOn: e.target.value })} /></Field>
          <Field label="Paid by"><select className="o-select" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>{payModes.map((m) => <option key={m}>{m}</option>)}</select></Field><Field label="Reference"><input className="o-input" maxLength={120} placeholder={payRef} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></Field></div>
      </ConfirmDialog>
    </div>
  );
}

export function CancelBooking({ d }: { d: BookingDetail }) {
  const { inr } = useMarket();
  const { busy, run } = useRun();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!isBoss(d.me) || d.booking.status !== 'active') return null;
  return (
    <><button className="crm-link bad" onClick={() => setOpen(true)}>Cancel this booking</button>
      <ConfirmDialog open={open} title={`Cancel ${d.booking.number}?`} confirmLabel="Cancel booking" cancelLabel="Keep it" variant="danger" confirmDisabled={busy || reason.trim().length < 3} onCancel={() => setOpen(false)} onConfirm={async () => { if (await run(() => cancelBookingAction({ id: d.booking.id, reason }), 'Booking cancelled')) setOpen(false); }}>
        <p>{d.booking.unitNo} goes back on sale. {d.booking.paid ? `${inr(d.booking.paid)} was received; refund it outside the CRM.` : ''}</p><Field label="Reason"><textarea className="o-input" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </ConfirmDialog></>
  );
}
export const PrintButton = () => <Button className="noprint" onClick={() => window.print()}>Print or save as PDF</Button>;
