'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Button, Chip, ConfirmDialog, Field, Segmented } from '@orbit/ui';
import { changeUnitsAction, removeUnitsAction, saveProjectAction } from '../actions';
import { DEFAULT_PLAN, listPrice, planTotal } from '../config';
import type { Setup } from '../server/units';
import { columnsOf, frontOf } from '../tower';
import { useMarket } from './market';
import { mixOf, tint, TowerBuilder } from './TowerBuilder';
import { useRun } from './useRun';

type Unit = Setup['units'][number];
type Card = Setup['project'] & { units: number; available: number; booked: number };
const at = (id: string, step?: string) => `/estatedesk/admin/projects/setup?id=${id}${step ? `&step=${step}` : ''}`;

export function ProjectList({ projects }: { projects: Card[] }) {
  const { inr } = useMarket();
  if (!projects.length) return <div className="o-panel crm-start"><h2>Add your first project</h2><p className="muted">Four short steps: the project, its towers and units, the prices, and the payment stages. Your sales team sees it when you say it is ready.</p><Link className="o-btn primary" href="/estatedesk/admin/projects/setup">Add project</Link></div>;
  return (
    <div className="crm-cards">
      {projects.map((p) => (
        <article key={p.id} className="o-panel crm-proj">
          <div className="o-panel-head"><h2>{p.name}</h2><Chip tone={p.active ? 'ok' : 'warn'}>{p.active ? 'Sales can see it' : 'Hidden from sales'}</Chip></div>
          <p className="muted">{[p.location, p.possession ? `ready ${p.possession}` : null].filter(Boolean).join(', ') || 'No place set yet'}</p>
          <p>{p.units ? `${p.units} units, ${p.available} available, ${p.booked} sold.` : 'No units yet.'} {p.rate ? `${inr(p.rate)} per sq ft.` : 'No rate yet.'}</p>
          <div className="o-row crm-wrap"><Link className="o-btn small primary" href={at(p.id, 'units')}>Units</Link><Link className="o-btn small" href={at(p.id, 'prices')}>Prices</Link><Link className="o-btn small" href={at(p.id, 'stages')}>Payment stages</Link><Link className="o-btn small" href={at(p.id)}>Details</Link></div>
        </article>
      ))}
    </div>
  );
}

const STEPS = [['details', 'Project details'], ['units', 'Towers and units'], ['prices', 'Prices'], ['stages', 'Payment stages']] as const;
type Step = (typeof STEPS)[number][0];

export function ProjectSetup({ d, start }: { d: Setup | null; start?: string }) {
  const [step, setStep] = useState<Step>(d ? (STEPS.find(([k]) => k === start)?.[0] ?? 'details') : 'details');
  const { busy, run } = useRun();
  const units = d?.units ?? [], p = d?.project;
  const noPrice = units.filter((u) => u.list <= 0).length;
  const done: Record<Step, boolean> = { details: !!p, units: units.length > 0, prices: units.length > 0 && !noPrice, stages: !!p && planTotal(p.plan) === 100 };
  const note: Record<Step, string> = {
    details: p ? p.location || 'Saved' : 'Name and place', units: units.length ? `${units.length} units` : 'Draw one floor',
    prices: !done.prices ? 'Not set yet' : 'Set', stages: p ? `${p.plan.length} stages` : 'When buyers pay',
  };
  const go = (s: Step) => { setStep(s); window.scrollTo(0, 0); if (p) window.history.replaceState(null, '', at(p.id, s)); };
  const show = (active: boolean) => run(() => saveProjectAction({ ...plain(p!), active }), active ? 'Your sales team can see this project now' : 'Hidden from the sales team');
  const pane = (s: Step, body: ReactNode) => <div className="o-stack" hidden={step !== s}>{body}</div>;
  return (
    <>
      <nav className="crm-wiz" aria-label="Steps">
        {STEPS.map(([k, label], i) => <button key={k} type="button" disabled={!p && k !== 'details'} aria-current={step === k ? 'step' : undefined} className={done[k] ? 'done' : ''} onClick={() => go(k)}><i aria-hidden="true">{done[k] ? '✓' : i + 1}</i><span>{label}<small>{note[k]}</small></span></button>)}
      </nav>
      {p && (
        <div className={`crm-live${p.active ? ' on' : ''}`}>
          <p><strong>{p.active ? 'Your sales team can see this project.' : 'Hidden from your sales team.'}</strong> {p.active ? (noPrice ? `${noPrice} units have no price.` : '') : done.units && done.prices ? 'It has units and prices, so it is ready to show.' : 'Add units and prices, then show it.'}</p>
          {p.active ? <><Link className="o-btn small" href={`/estatedesk/units?project=${p.id}`}>See the building</Link><Button size="small" disabled={busy} onClick={() => void show(false)}>Hide</Button></> : <Button size="small" variant="primary" disabled={busy || !done.units || !done.prices} onClick={() => void show(true)}>Show to sales team</Button>}
        </div>
      )}
      {pane('details', <Details p={p} next={() => go('units')} />)}
      {p && pane('units', <>
        <TowerBuilder key={units.length} projectId={p.id} units={units} />
        <UnitPicker p={p} units={units} show="type" />
        {units.length > 0 && <div><Button variant="primary" onClick={() => go('prices')}>Next: prices</Button></div>}
      </>)}
      {p && pane('prices', <>
        <Rates key={`${p.rate} ${p.floorRise} ${p.parkingPrice} ${p.amenitiesPrice}`} p={p} units={units} />
        <TypePrices p={p} units={units} />
        <UnitPicker p={p} units={units} show="price" />
        <div><Button variant="primary" onClick={() => go('stages')}>Next: payment stages</Button></div>
      </>)}
      {p && pane('stages', <Stages p={p} />)}
    </>
  );
}

/** The project as the save action takes it. */
const plain = (p: Setup['project']) => ({ id: p.id, name: p.name, location: p.location ?? '', reraNo: p.reraNo ?? '', possession: p.possession ?? '', rate: p.rate, floorRise: p.floorRise, parkingPrice: p.parkingPrice, amenitiesPrice: p.amenitiesPrice, plan: p.plan.length ? p.plan : DEFAULT_PLAN, active: p.active });

function Details({ p, next }: { p?: Setup['project']; next: () => void }) {
  const M = useMarket(), router = useRouter();
  const { busy, run } = useRun();
  const [v, setV] = useState({ name: p?.name ?? '', location: p?.location ?? '', reraNo: p?.reraNo ?? '', possession: p?.possession ?? '' });
  const field = (k: keyof typeof v, label: string, hint = '') => <Field label={label}><input className="o-input" value={v[k]} placeholder={hint} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>;
  async function save() {
    // A new project stays hidden until it has units and prices.
    const base = p ? plain(p) : { rate: 0, floorRise: 0, parkingPrice: 0, amenitiesPrice: 0, plan: DEFAULT_PLAN, active: false };
    const r = await run(() => saveProjectAction({ ...base, ...v }), 'Project saved');
    if (r && !p) router.push(at(r.id, 'units'));
    else if (r) next();
  }
  return (
    <form className="o-panel o-stack crm-narrow" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <h2>About the project</h2>
      <div className="crm-form">{field('name', 'Project name')}{field('location', 'Place', M.place)}{field('possession', 'Ready by', 'Dec 2028')}{field('reraNo', 'RERA number (if you have it)')}</div>
      <div><Button type="submit" variant="primary" disabled={busy || v.name.trim().length < 2}>{p ? 'Save and go to units' : 'Create project and add units'}</Button></div>
    </form>
  );
}

const HOW = [['project', 'Use the project rate'], ['rate', 'Own rate per sq ft'], ['fixed', 'One fixed price'], ['percent', 'More or less by %'], ['amount', 'More or less by amount']] as const;
type How = (typeof HOW)[number][0];
const said = (r: { changed: number; skipped: number }) => `${r.changed} units changed${r.skipped ? `, ${r.skipped} sold or on hold left as they are` : ''}`;

function Rates({ p, units }: { p: Setup['project']; units: Unit[] }) {
  const { inr, symbol } = useMarket();
  const { busy, run } = useRun();
  const [v, setV] = useState({ rate: String(p.rate || ''), floorRise: String(p.floorRise || ''), parkingPrice: String(p.parkingPrice || ''), amenitiesPrice: String(p.amenitiesPrice || '') });
  const n = { rate: Number(v.rate) || 0, floorRise: Number(v.floorRise) || 0, parkingPrice: Number(v.parkingPrice) || 0, amenitiesPrice: Number(v.amenitiesPrice) || 0 };
  const changed = (Object.keys(n) as (keyof typeof n)[]).some((k) => n[k] !== p[k]);
  const own = units.filter((u) => u.price !== null).length;
  const follow = units.filter((u) => u.price === null);
  // One low and one high unit of each type, so the admin sees what the rate means.
  const samples = [...new Set(follow.map((u) => u.type))].slice(0, 3).flatMap((t) => { const l = follow.filter((u) => u.type === t).sort((a, b) => a.floor - b.floor); return l.at(-1)!.floor === l[0].floor ? [l[0]] : [l[0], l.at(-1)!]; });
  const field = (k: keyof typeof v, label: string, help?: string) => <Field label={`${label} (${symbol})`} help={help}><input className="o-input" type="number" min={0} step="any" inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>;
  return (
    <form className="o-panel o-stack" onSubmit={(e) => { e.preventDefault(); void run(() => saveProjectAction({ ...plain(p), ...n }), 'Prices saved'); }}>
      <h2>Price for the whole project</h2>
      <div className="crm-form four">{field('rate', 'Rate per sq ft')}{field('floorRise', 'Extra for each higher floor', 'Per sq ft, from the second floor')}{field('parkingPrice', 'One parking space')}{field('amenitiesPrice', 'Amenities and club')}</div>
      {n.rate > 0 && samples.length > 0 && <div className="crm-eg">{samples.map((u) => <div key={u.id}><small>{u.unitNo}, {u.type}, floor {u.floor}</small><strong>{inr(listPrice({ ...u, price: null }, n))}</strong><small>{u.area} sq ft</small></div>)}</div>}
      {own > 0 && <p className="muted">{own} units have their own price. They do not change with this rate.</p>}
      <div className="o-row crm-wrap"><Button type="submit" variant="primary" disabled={busy || !changed}>Save prices</Button><span className="faint">Bookings already made keep their price.</span></div>
    </form>
  );
}

function TypePrices({ p, units }: { p: Setup['project']; units: Unit[] }) {
  const M = useMarket();
  const types = mixOf(units, M.units);
  if (!types.length) return <div className="o-panel"><p className="muted">Add units first. Then you can give each type its own price here.</p></div>;
  return (
    <div className="o-panel o-stack">
      <div><h2>Price for each type</h2><p className="muted">For example, a higher rate for 3BHK. Leave a type on the project rate if it needs nothing special.</p></div>
      <div className="crm-types">{types.map(([type]) => <TypeRow key={type} p={p} type={type} units={units.filter((u) => u.type === type)} />)}</div>
    </div>
  );
}
function TypeRow({ p, type, units }: { p: Setup['project']; type: string; units: Unit[] }) {
  const M = useMarket();
  const { busy, run } = useRun();
  const [how, setHow] = useState<How>('rate'), [value, setValue] = useState('');
  const open = units.filter((u) => u.status !== 'booked'), prices = units.map((u) => u.list), low = Math.min(...prices), high = Math.max(...prices), own = units.filter((u) => u.price !== null).length;
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (await run(() => changeUnitsAction({ projectId: p.id, ids: open.map((u) => u.id), price: { how, value: value || 0 } }), `${type} prices saved`)) setValue(''); }}>
      <div><strong className="crm-type" style={tint(type, M.units)}>{type}</strong><small>{units.length} units{own ? `, ${own} with own price` : ''}</small></div>
      <div className="now"><strong>{high <= 0 ? 'No price yet' : low === high ? M.inr(low) : `${M.short(low)} to ${M.short(high)}`}</strong><small>Price now</small></div>
      <select className="o-select" aria-label={`How to price ${type}`} value={how} onChange={(e) => setHow(e.target.value as How)}>{HOW.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      {how === 'project' ? <span /> : <input className="o-input" type="number" step="any" aria-label={`${type} ${how === 'percent' ? 'percent' : 'amount'}`} placeholder={hint(how, M.symbol)} value={value} onChange={(e) => setValue(e.target.value)} />}
      <Button type="submit" disabled={busy || !open.length || (how !== 'project' && !Number(value))}>Set</Button>
    </form>
  );
}
const hint = (how: How, symbol: string) => (how === 'percent' ? '5 or -5' : how === 'rate' ? `${symbol} per sq ft` : how === 'amount' ? `${symbol}, or -${symbol}` : symbol);

/** Every tower drawn floor by floor. Choose units one by one, by floor, by line or by type, and change them together. */
function UnitPicker({ p, units, show }: { p: Setup['project']; units: Unit[]; show: 'type' | 'price' }) {
  const M = useMarket();
  const { busy, run } = useRun();
  const [on, setOn] = useState<Set<string>>(new Set());
  const none = { type: '', area: '', facing: '', sale: '' as '' | 'open' | 'closed', how: '' as '' | How, value: '' };
  const [v, setV] = useState(none);
  const [sure, setSure] = useState(false);
  if (!units.length) return null;
  const pick = (list: Unit[]) => { const ids = list.filter((u) => u.status !== 'booked').map((u) => u.id), all = ids.every((id) => on.has(id)), next = new Set(on); for (const id of ids) if (all) next.delete(id); else next.add(id); setOn(next); };
  const chosen = units.filter((u) => on.has(u.id));
  const ids = chosen.map((u) => u.id);
  const clear = () => { setOn(new Set()); setV(none); };
  const ready = v.type || v.area || v.facing || v.sale || (v.how && (v.how === 'project' || Number(v.value)));
  async function apply() {
    const r = await run(() => changeUnitsAction({ projectId: p.id, ids, type: v.type, area: v.area, facing: v.facing, sale: v.sale, price: v.how ? { how: v.how, value: v.value || 0 } : null }), 'Units saved');
    if (r) clear();
  }
  const towers = [...new Set(units.map((u) => u.tower))];
  return (
    <div className="o-panel o-stack">
      <div><h2>{show === 'price' ? 'Price of single units' : 'Units you have'}</h2><p className="muted">Click units to choose them. Click a floor number, the number above a line or a type to choose them all, then change them together.</p></div>
      <div className="crm-picks">{mixOf(units, M.units).map(([t, n]) => <button key={t} type="button" onClick={() => pick(units.filter((u) => u.type === t))}>All {t} ({n})</button>)}<button type="button" onClick={() => pick(units)}>Everything</button></div>
      <div className="crm-plans">
        {towers.map((t) => { const mine = units.filter((u) => u.tower === t), c = columnsOf(mine), front = frontOf(c); return (
          <section key={t}><h3><button type="button" className="crm-link" onClick={() => pick(mine)}>Tower {t}</button> <span className="faint">{mine.length} units</span></h3>
            <div className="o-scroll"><table className="crm-plan"><thead><tr><th />{Array.from({ length: c.columns }, (_, i) => <th key={i} className={i === front ? 'gap' : ''}><button type="button" aria-label={`Choose line ${i + 1} of tower ${t}`} onClick={() => pick([...c.rows.values()].flat().filter((r) => r.column === i).map((r) => r.unit))}>{i + 1}</button></th>)}</tr></thead>
              <tbody>{[...c.floors].reverse().map((f) => { const row = c.rows.get(f)!; return <tr key={f}><th><button type="button" aria-label={`Choose floor ${f} of tower ${t}`} onClick={() => pick(row.map((r) => r.unit))}>{f}</button></th>{Array.from({ length: c.columns }, (_, i) => { const u = row.find((r) => r.column === i)?.unit; return <td key={i} className={i === front ? 'gap' : ''}>{u && <button type="button" className={`cell ${u.status}`} style={u.status === 'booked' ? undefined : tint(u.type, M.units)} disabled={u.status === 'booked'} aria-pressed={on.has(u.id)} title={`${u.unitNo}, ${u.type}, ${u.area} sq ft${u.facing ? `, ${u.facing}` : ''}`} onClick={() => pick([u])}><b>{u.unitNo.replace(`${t}-`, '')}</b><span>{show === 'price' ? (u.list > 0 ? M.short(u.list) : 'No price') : u.type}</span><small>{u.status === 'booked' ? 'Sold' : u.status === 'blocked' ? 'Not for sale' : u.status === 'held' ? 'On hold' : show === 'price' ? u.type + (u.price !== null ? ', own' : '') : `${u.area} sq ft`}</small></button>}</td>; })}</tr>; })}</tbody></table></div>
          </section>); })}
      </div>
      {chosen.length > 0 && (
        <form className="crm-change" aria-label="Change chosen units" onSubmit={(e) => { e.preventDefault(); void apply(); }}>
          <strong>{chosen.length} {chosen.length === 1 ? `unit: ${chosen[0].unitNo}` : 'units chosen'}</strong>
          <div className="fields">
            {show === 'type' && <>
              <select className="o-select" aria-label="New type" value={v.type} onChange={(e) => setV({ ...v, type: e.target.value })}><option value="">Same type</option>{M.units.map((t) => <option key={t}>{t}</option>)}</select>
              <input className="o-input" type="number" min={1} step="any" aria-label="New area" placeholder="Same area" value={v.area} onChange={(e) => setV({ ...v, area: e.target.value })} />
              <select className="o-select" aria-label="For sale or not" value={v.sale} onChange={(e) => setV({ ...v, sale: e.target.value as typeof v.sale })}><option value="">Sale: no change</option><option value="open">For sale</option><option value="closed">Not for sale</option></select>
            </>}
            {show === 'price' && <>
              <select className="o-select" aria-label="How to change the price" value={v.how} onChange={(e) => setV({ ...v, how: e.target.value as How })}><option value="">Choose the price</option>{HOW.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              {v.how && v.how !== 'project' && <input className="o-input" type="number" step="any" aria-label="New value" placeholder={hint(v.how, M.symbol)} value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} />}
            </>}
          </div>
          <div className="o-row"><Button type="submit" variant="primary" disabled={busy || !ready}>Save change</Button><Button disabled={busy} onClick={clear}>Cancel</Button>{show === 'type' && <button type="button" className="crm-link bad" disabled={busy} onClick={() => setSure(true)}>Remove</button>}</div>
        </form>
      )}
      <ConfirmDialog open={sure} title={`Remove ${chosen.length} units?`} confirmLabel="Remove units" variant="danger" confirmDisabled={busy} onCancel={() => setSure(false)} onConfirm={async () => { setSure(false); if (await run(() => removeUnitsAction({ projectId: p.id, ids }), 'Units removed')) clear(); }}>
        <p>Use this for units added by mistake. Units on hold or with sales history stay.</p>
      </ConfirmDialog>
    </div>
  );
}

function Stages({ p }: { p: Setup['project'] }) {
  const { busy, run } = useRun();
  const [plan, setPlan] = useState(p.plan.length ? p.plan : DEFAULT_PLAN);
  const total = planTotal(plan), set = (i: number, v: Partial<(typeof plan)[number]>) => setPlan(plan.map((x, j) => (j === i ? { ...x, ...v } : x)));
  return (
    <div className="o-panel o-stack crm-narrow">
      <div className="o-panel-head"><h2>When the buyer pays</h2><Chip tone={total === 100 ? 'ok' : 'bad'}>{total}% of 100%</Chip></div>
      <div className="crm-split" aria-hidden="true">{plan.map((s, i) => <i key={i} style={{ flexGrow: Math.max(0, s.pct) }} />)}</div>
      {plan.map((s, i) => <div key={i} className="crm-stage"><input className="o-input" aria-label={`Stage ${i + 1}`} value={s.name} onChange={(e) => set(i, { name: e.target.value })} /><input className="o-input" type="number" min={0} max={100} step="any" aria-label={`Stage ${i + 1} percent`} value={s.pct} onChange={(e) => set(i, { pct: Number(e.target.value) })} /><Button size="small" aria-label={`Remove ${s.name}`} onClick={() => setPlan(plan.filter((_, j) => j !== i))}>Remove</Button></div>)}
      <div className="o-row crm-wrap"><Button size="small" onClick={() => setPlan([...plan, { name: '', pct: Math.max(0, 100 - total) }])}>Add stage</Button><Button size="small" onClick={() => setPlan(DEFAULT_PLAN)}>Use the usual stages</Button></div>
      <div className="o-row crm-wrap"><Button variant="primary" disabled={busy || total !== 100} onClick={() => void run(() => saveProjectAction({ ...plain(p), plan }), 'Payment stages saved')}>Save payment stages</Button><span className="faint">For new bookings. Bookings already made keep their stages.</span></div>
    </div>
  );
}
