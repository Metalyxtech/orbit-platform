'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@orbit/ui';
import { UNIT_LABEL } from '../config';
import type { UnitBoard } from '../server/units';
import { createBuilding, type Pin } from './building3d';
import { dateTime } from './format';
import { useMarket } from './market';

type Unit = UnitBoard['units'][number];

/** The project's towers in 3D. Every unit is a block in the colour of its status. */
export default function Building({ units, selected, faded, floor, tz, onPick, onFail }: { units: Unit[]; selected: string | null; faded: (u: Pick<Unit, 'id'>) => boolean; floor: number | null; tz: string; onPick: (id: string) => void; onFail: () => void }) {
  const { short, count } = useMarket();
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<ReturnType<typeof createBuilding> | null>(null);
  const [over, setOver] = useState<{ id: string; x: number; y: number } | null>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const [evening, setEvening] = useState(false);
  const [moving, setMoving] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const cb = useRef({ onPick, onFail });
  cb.current = { onPick, onFail };
  useEffect(() => {
    try {
      api.current = createBuilding(host.current!, { hover: (id, x, y) => setOver((o) => (id ? { id, x, y } : o && null)), pick: (id) => { setOver(null); cb.current.onPick(id); }, pins: setPins });
    } catch {
      cb.current.onFail(); // no 3D graphics on this device
    }
    return () => { api.current?.destroy(); api.current = null; };
  }, []);
  useEffect(() => { api.current?.show({ units, selected, faded, floor }); }, [units, selected, faded, floor]);
  useEffect(() => { api.current?.evening(evening); }, [evening]);
  useEffect(() => { api.current?.play(moving); }, [moving]);
  const byId = useMemo(() => new Map(units.map((u) => [u.id, u])), [units]);
  const u = over && byId.get(over.id);
  const tool = (label: string, act: () => void, face: React.ReactNode) => <button type="button" title={label} aria-label={label} onClick={act}>{face}</button>;
  return (
    <div className={`crm-3d${evening ? ' evening' : ''}${moving ? '' : ' still'}`}>
      <div className="crm-3d-sky" aria-hidden="true"><i /><i /><i /></div>
      <div ref={host} className="crm-3d-stage" role="img" aria-label="The building in 3D. Every unit is also in the floor chart." />
      <div className="crm-3d-pins" aria-hidden="true">{pins.map((p) => <span key={p.key} className={`${p.kind}${p.key === selected ? ' on' : ''}`} style={{ transform: `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)` }}>{p.text}</span>)}</div>
      {u && over && (
        <div className="crm-3d-tip" style={{ left: Math.max(8, Math.min(over.x + 16, (host.current?.clientWidth ?? 400) - 236)), top: over.y > 170 ? over.y - 14 : over.y + 20, transform: over.y > 170 ? 'translateY(-100%)' : undefined }}>
          <strong>{u.unitNo}<em className={u.status}>{UNIT_LABEL[u.status]}</em></strong>
          <span>{u.type}, {count(u.area)} sq ft{u.facing ? `, ${u.facing} facing` : ''}</span>
          <b>{short(u.list)}</b>
          {u.buyer && <span>{u.buyer}</span>}
          {u.holdUntil && <span>Held until {dateTime(u.holdUntil, tz)}</span>}
        </div>
      )}
      <div className="crm-3d-mode">
        <button type="button" onClick={() => setEvening(!evening)}>{evening ? 'Day' : 'Evening'}</button>
        <button type="button" onClick={() => setMoving(!moving)}>{moving ? 'Pause' : 'Play'}</button>
      </div>
      <div className="crm-3d-tools">
        {tool('Turn left', () => api.current?.turn(-1), <Icon name="left" size={18} />)}
        {tool('Turn right', () => api.current?.turn(1), <Icon name="right" size={18} />)}
        {tool('Closer', () => api.current?.zoom(0.8), '+')}
        {tool('Further away', () => api.current?.zoom(1.25), '−')}
        {tool('Show the whole project', () => api.current?.reset(), <Icon name="building" size={18} />)}
      </div>
    </div>
  );
}
