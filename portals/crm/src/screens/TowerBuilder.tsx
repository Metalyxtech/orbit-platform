'use client';
import { useState } from 'react';
import { Button, Field } from '@orbit/ui';
import { addTowerAction } from '../actions';
import type { Setup } from '../server/units';
import { layoutOf, layTower, type Flat, type Floors } from '../tower';
import { useMarket } from './market';
import { useRun } from './useRun';

/** Each type keeps its colour on every screen; its name is always written on it too. */
const TINTS = ['#e7e3f6', '#d8ecf7', '#dcefdc', '#fbe9c9', '#f8dede', '#d5efec', '#eee6d8', '#e4e8ec'];
export const tint = (type: string, types: string[]) => ({ background: TINTS[types.indexOf(type)] ?? '#eef0f2' });
/** How many of each type, in the usual order. */
export function mixOf(units: { type: string }[], types: string[]) {
  const n = new Map<string, number>();
  for (const u of units) n.set(u.type, (n.get(u.type) ?? 0) + 1);
  const place = (t: string) => (types.indexOf(t) + 1 || 99);
  return [...n].sort((a, b) => place(a[0]) - place(b[0]));
}

const FACES = ['East', 'West', 'North', 'South', 'North-East', 'South-West', 'North-West', 'South-East'];
const across = (f: string) => FACES[FACES.indexOf(f) ^ 1] ?? 'West';
const nextName = (used: string[]) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((c) => !used.includes(c)) ?? '';

/** Draw one floor, front and back; every other floor is made from it. */
export function TowerBuilder({ projectId, units }: { projectId: string; units: Setup['units'] }) {
  const M = useMarket();
  const { busy, run } = useRun();
  const towers = [...new Set(units.map((u) => u.tower))];
  const [open, setOpen] = useState(!units.length);
  const known = (type: string, floors: Floors[]) => [...floors.flatMap((f) => [...f.front, ...f.back]), ...units].find((u) => u.type === type && Number(u.area))?.area ?? '';
  const flat = (type: string): Flat => ({ type, area: known(type, []) });
  const [small, big] = [M.units[1], M.units[2]];
  const [tower, setTower] = useState(nextName(towers));
  const [faces, setFaces] = useState({ frontFacing: 'East', backFacing: 'West' });
  const [floors, setFloors] = useState<Floors[]>([{ from: 1, to: 10, front: [flat(small), flat(small)], back: [flat(big), flat(big)] }]);
  const [at, setAt] = useState(0);
  const [skip, setSkip] = useState<string[]>([]);
  if (!open) return <div className="o-row"><Button variant="primary" onClick={() => setOpen(true)}>Add a tower</Button></div>;

  const g = floors[Math.min(at, floors.length - 1)];
  const change = (v: Partial<Floors>) => setFloors(floors.map((f) => (f === g ? { ...f, ...v } : f)));
  const use = (v: Floors[], f = faces) => { setFloors(v); setFaces(f); setAt(0); setSkip([]); };
  const one = (front: Flat[], back: Flat[], to: number) => use([{ from: 1, to, front, back }]);
  const all = layTower({ tower, ...faces, floors, skip: [] }), made = all.filter((u) => !skip.includes(`${u.floor}:${u.no}`));
  const taken = new Set(units.map((u) => u.unitNo)), exists = made.filter((u) => taken.has(u.unitNo)).length;
  const noArea = floors.some((f) => [...f.front, ...f.back].some((u) => !(Number(u.area) > 0)));
  const sorted = [...floors].sort((a, b) => Number(a.from) - Number(b.from));
  const problem = !tower.trim() ? 'Enter the tower name.' : floors.some((f) => f.from === '' || f.to === '' || Number(f.to) < Number(f.from)) ? 'Check the floor numbers.' : sorted.some((f, i) => i > 0 && Number(f.from) <= Number(sorted[i - 1].to)) ? 'A floor is in two layouts. Change the floor numbers.' : !made.length ? 'Add units on the floor.' : made.length > 1500 ? 'Add up to 1,500 units at a time.' : noArea ? 'Enter the area of every unit.' : made.length === exists ? 'These units already exist. Change the tower name or the floors.' : '';
  const nos = [...new Map(all.map((u) => [u.no, u.back])).entries()].sort((a, b) => a[0] - b[0]), firstBack = nos.find(([, b]) => b)?.[0];
  const cells = new Map(all.map((u) => [`${u.floor}:${u.no}`, u]));
  const levels = [...new Set(all.map((u) => u.floor))].sort((a, b) => b - a);
  const start = Math.max(0, ...floors.map((f) => f.front.length));

  const side = (key: 'front' | 'back', title: string) => {
    const list = g[key], set = (v: Flat[]) => change({ [key]: v }), face = key === 'front' ? 'frontFacing' : 'backFacing';
    return (
      <div className="crm-side">
        <div className="crm-side-head"><strong>{title}</strong><label>faces <select className="o-select" aria-label={`${title} faces`} value={faces[face]} onChange={(e) => setFaces({ [face]: e.target.value, [key === 'front' ? 'backFacing' : 'frontFacing']: across(e.target.value) } as typeof faces)}>{[...new Set([faces[face], ...FACES])].filter(Boolean).map((f) => <option key={f}>{f}</option>)}</select></label></div>
        <div className="crm-flats">
          {list.map((u, i) => { const no = (key === 'front' ? 0 : start) + i + 1, name = `${title} unit ${i + 1}`, put = (v: Partial<Flat>) => set(list.map((x, j) => (j === i ? { ...x, ...v } : x))); return (
            <div key={i} className="crm-flat" style={tint(u.type, M.units)}>
              <div><b>{String(no).padStart(2, '0')}</b><button type="button" aria-label={`Remove ${name}`} onClick={() => set(list.filter((_, j) => j !== i))}>×</button></div>
              <select className="o-select" aria-label={`${name} type`} value={u.type} onChange={(e) => put({ type: e.target.value, area: known(e.target.value, floors) })}>{[...new Set([...M.units, u.type])].map((t) => <option key={t}>{t}</option>)}</select>
              <label className="area"><input className="o-input" type="number" min={1} step="any" inputMode="decimal" aria-label={`${name} area`} value={u.area} onChange={(e) => put({ area: e.target.value })} onBlur={() => { if (Number(u.area)) setFloors(floors.map((f) => ({ ...f, front: f.front.map((x) => (x.type === u.type && !x.area ? { ...x, area: u.area } : x)), back: f.back.map((x) => (x.type === u.type && !x.area ? { ...x, area: u.area } : x)) }))); }} /> sq ft</label>
            </div>); })}
          <button type="button" className="crm-flat add" aria-label={`Add a unit on the ${key} side`} onClick={() => set([...list, { ...(list.at(-1) ?? flat(small)) }])}><span>+</span>Add unit</button>
        </div>
      </div>
    );
  };
  return (
    <div className="o-panel o-stack crm-build">
      <div className="o-panel-head"><div><h2>Add a tower</h2><p className="muted">Draw one floor. All other floors are made from it.</p></div>{units.length > 0 && <Button size="small" onClick={() => setOpen(false)}>Close</Button>}</div>
      <div><small className="muted">Start from</small>
        <div className="crm-picks">
          <button type="button" onClick={() => one([flat(small), flat(small)], [flat(big), flat(big)], 10)}>{small} front, {big} back</button>
          <button type="button" onClick={() => one([flat(small), flat(small)], [flat(small), flat(small)], 10)}>All {small}</button>
          <button type="button" onClick={() => one(Array.from({ length: 10 }, () => flat('Villa')), [], 1)}>Row of villas</button>
          {towers.map((t) => <button key={t} type="button" onClick={() => { const c = layoutOf(units.filter((u) => u.tower === t)), f = c.frontFacing || 'East'; use(c.floors, { frontFacing: f, backFacing: c.backFacing || across(f) }); }}>Same as tower {t}</button>)}
        </div>
      </div>
      <div className="crm-form three"><Field label="Tower or block name"><input className="o-input" value={tower} maxLength={12} onChange={(e) => setTower(e.target.value)} /></Field></div>
      <div className="crm-build-cols"><div className="o-stack">
      <div className="crm-levels" role="group" aria-label="Floor layouts">
        {floors.map((f, i) => <button key={i} type="button" aria-pressed={f === g} onClick={() => setAt(i)}>{f.from === f.to ? `Floor ${f.from}` : `Floors ${f.from} to ${f.to}`}</button>)}
        <button type="button" className="new" onClick={() => { const top = Math.max(...floors.map((f) => Number(f.to) || 0)) + 1; setFloors([...floors, { from: top, to: top, front: g.front.map((u) => ({ ...u })), back: g.back.map((u) => ({ ...u })) }]); setAt(floors.length); }}>+ Some floors are different</button>
      </div>
      <div className="crm-form three">
        <Field label="From floor"><input className="o-input" type="number" min={0} max={200} value={g.from} onChange={(e) => change({ from: e.target.value })} /></Field><Field label="To floor"><input className="o-input" type="number" min={0} max={200} value={g.to} onChange={(e) => change({ to: e.target.value })} /></Field>
        {floors.length > 1 && <button type="button" className="crm-link bad" onClick={() => { setFloors(floors.filter((f) => f !== g)); setAt(0); }}>Remove this layout</button>}
      </div>
      <div className="crm-floorplan">{side('back', 'Back side')}<div className="crm-core" aria-hidden="true">Corridor, lift and stairs</div>{side('front', 'Front side')}</div>
      </div>
      {all.length > 0 && all.length <= 1500 && <div><h3>Your tower</h3><p className="muted">Click a place to leave it out, for example for a terrace.</p>
        <div className="o-scroll crm-preview"><table className="crm-plan"><tbody>{levels.map((f) => <tr key={f}><th>{f}</th>{nos.map(([no]) => { const u = cells.get(`${f}:${no}`), k = `${f}:${no}`, out = skip.includes(k); return <td key={no} className={no === firstBack && no > 1 ? 'gap' : ''}>{u && <button type="button" className={`cell${out ? ' out' : ''}`} style={out ? undefined : tint(u.type, M.units)} aria-pressed={!out} aria-label={`${u.unitNo}, ${u.type}`} onClick={() => setSkip(out ? skip.filter((x) => x !== k) : [...skip, k])}><b>{u.unitNo.slice(tower.length + 1)}</b><span>{out ? 'Left out' : u.type}</span></button>}</td>; })}</tr>)}</tbody></table></div></div>}
      </div>
      <div className="crm-total"><p><strong>{made.length} units</strong> {mixOf(made, M.units).map(([t, n]) => `${n} ${t}`).join(', ')}{exists > 0 && made.length > exists && <span className="muted">. {exists} already exist and stay as they are</span>}</p>
        {problem && <p className="crm-late">{problem}</p>}
        <Button variant="primary" disabled={busy || !!problem} onClick={() => void run(() => addTowerAction({ projectId, tower: tower.trim(), ...faces, floors, skip }), `Tower ${tower.trim()} added`)}>Add {made.length - exists} units</Button></div>
    </div>
  );
}
