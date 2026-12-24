'use client';
import { useEffect, useRef, useState } from 'react';
import { Button, Icon } from '@orbit/ui';
import { checkOutAction, confirmCheckInAction, saveTargetAction, startCheckInAction } from '../actions';
import type { Attendance } from '../server/attendance';
import { clock } from './format';
import { useRun } from './useRun';

/** A square 480 px JPEG (about 40 KB), so it uploads quickly on a weak signal and costs almost nothing to keep. */
async function shrink(src: HTMLVideoElement | ImageBitmap): Promise<Blob | null> {
  const [w, h] = src instanceof HTMLVideoElement ? [src.videoWidth, src.videoHeight] : [src.width, src.height];
  const s = Math.min(w, h);
  if (!s) return null;
  const c = document.createElement('canvas');
  c.width = c.height = 480;
  c.getContext('2d')!.drawImage(src, (w - s) / 2, (h - s) / 2, s, s, 0, 0, 480, 480);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.75));
}
const locate = () =>
  new Promise<{ lat: number; lng: number; accuracy: number } | null>((ok) => {
    if (!navigator.geolocation) return ok(null);
    navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }), () => ok(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  });

/** Selfie check-in: open the camera, one tap takes the photo, the place and the time together. */
export function CheckIn({ d, tz }: { d: Attendance; tz: string }) {
  const { busy, run, toast, router } = useRun();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [mode, setMode] = useState<'idle' | 'camera' | 'file'>('idle');
  const [step, setStep] = useState('');
  const stop = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; };
  useEffect(() => stop, []);
  useEffect(() => { if (mode === 'camera' && video.current) video.current.srcObject = stream.current; }, [mode]);

  async function open() {
    if (!d.selfieRequired) return void send(null);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } }, audio: false });
      setMode('camera');
    } catch {
      setMode('file'); // No camera permission in the browser: the phone's own camera app still works.
    }
  }
  async function send(photo: Blob | null) {
    if (d.selfieRequired && !photo) return toast('The photo could not be taken. Try again.', 'bad');
    setStep('Finding your location…');
    const at = await locate();
    setStep('Checking you in…');
    const r = await startCheckInAction({ at, size: photo?.size ?? null });
    if (!r.ok) return void (setStep(''), toast(r.error, 'bad'));
    if (r.data.url && photo) {
      const up = await fetch(r.data.url, { method: 'PUT', body: photo, headers: { 'content-type': 'image/jpeg' } }).catch(() => null);
      if (!up?.ok) return void (setStep(''), toast('The photo did not upload, so you are not checked in yet. Try again.', 'bad'));
      const c = await confirmCheckInAction({ id: r.data.id });
      if (!c.ok) return void (setStep(''), toast(c.error, 'bad'));
    }
    stop();
    setMode('idle');
    setStep('');
    toast(at ? 'Checked in. Have a good day.' : 'Checked in, but your location was off.');
    router.refresh();
  }
  const t = d.today;
  if (t)
    return (
      <section className="o-panel crm-check done">
        <span className="crm-tick"><Icon name="check" size={26} /></span>
        <div><h2>{t.outAt ? 'Your day is finished' : 'You are checked in'}</h2><p>In at {clock(t.inAt, tz)}{t.late ? ', late' : ''}{t.outAt ? `, out at ${clock(t.outAt, tz)}` : ''}. {t.place === 'onsite' ? `At ${t.siteName}.` : t.place === 'away' ? `Away from ${t.siteName}.` : ''}</p></div>
        <Button variant={t.outAt ? undefined : 'primary'} disabled={busy} onClick={() => void run(() => checkOutAction(), 'Checked out')}>{t.outAt ? 'Check out again' : 'Check out'}</Button>
      </section>
    );
  return (
    <section className="o-panel crm-check">
      {mode === 'camera' && <video ref={video} autoPlay playsInline muted aria-label="Camera" />}
      <div>
        <h2>{mode === 'idle' ? 'Check in' : 'Look at the camera'}</h2>
        <p>{mode === 'idle' ? `Work starts at ${d.workStart}. ${d.selfieRequired ? 'We take one selfie and your location when you tap the button, and nothing after that.' : 'We save the time and your location when you tap the button.'}` : 'One tap takes the photo, your location and the time.'}</p>
        {mode === 'idle' && <Button variant="primary" className="crm-big" disabled={!!step} onClick={() => void open()}>{step || (d.selfieRequired ? 'Open camera' : 'Check in')}</Button>}
        {mode === 'camera' && <div className="o-row crm-wrap"><Button variant="primary" className="crm-big" disabled={!!step} onClick={async () => void send(video.current && (await shrink(video.current)))}>{step || 'Take selfie and check in'}</Button><Button disabled={!!step} onClick={() => (stop(), setMode('idle'))}>Cancel</Button></div>}
        {mode === 'file' && <label className="o-btn primary crm-big">{step || 'Take a selfie'}<input type="file" accept="image/*" capture="user" hidden disabled={!!step} onChange={async (e) => { const f = e.target.files?.[0]; if (f) void send(await createImageBitmap(f).then(shrink).catch(() => null)); }} /></label>}
      </div>
    </section>
  );
}

export function TargetRow({ row, month, canSet }: { row: { id: string; name: string; bookings: number; visits: number }; month: string; canSet: boolean }) {
  const { busy, run } = useRun();
  const [v, setV] = useState({ bookings: String(row.bookings), visits: String(row.visits) });
  if (!canSet) return <><td className="num">{row.bookings || '–'}</td><td className="num">{row.visits || '–'}</td></>;
  const save = () => { if (Number(v.bookings) !== row.bookings || Number(v.visits) !== row.visits) void run(() => saveTargetAction({ id: row.id, month, bookings: Number(v.bookings) || 0, visits: Number(v.visits) || 0 }), 'Target saved'); };
  return <>{(['bookings', 'visits'] as const).map((k) => <td key={k} className="num"><input className="o-input crm-num" type="number" min={0} aria-label={`${k} target for ${row.name}`} value={v[k]} disabled={busy} onChange={(e) => setV({ ...v, [k]: e.target.value })} onBlur={save} /></td>)}</>;
}
