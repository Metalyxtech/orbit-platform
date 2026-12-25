'use client';
import { useState, type ReactNode } from 'react';

// Ticking projects or property sites, for one person or for several. value null = all of them.

export interface Option { id: string; name: string; note?: ReactNode }

export function CheckList({ options, value, onChange, label }: { options: Option[]; value: string[]; onChange: (v: string[]) => void; label: string }) {
  const [q, setQ] = useState('');
  const t = q.trim().toLowerCase();
  const shown = t ? options.filter((o) => o.name.toLowerCase().includes(t)) : options;
  return (
    <div className="pa-list" role="group" aria-label={label}>
      {options.length > 8 && <input className="o-input" type="search" placeholder={`Search ${label.toLowerCase()}`} aria-label={`Search ${label.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="pa-options">
        {shown.map((o) => (
          <label key={o.id} className={value.includes(o.id) ? 'on' : undefined}>
            <input type="checkbox" checked={value.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))} />
            <span>
              {o.name}
              {o.note && <small>{o.note}</small>}
            </span>
          </label>
        ))}
        {!shown.length && <p className="muted">Nothing matches.</p>}
      </div>
    </div>
  );
}

export function SitePicker({ title, all, only, none, options, value, onChange }: { title: string; all: string; only: string; none: string; options: Option[]; value: string[] | null; onChange: (v: string[] | null) => void }) {
  return (
    <fieldset className="pa-pick">
      <legend>{title}</legend>
      <label className="pa-radio">
        <input type="radio" checked={value === null} onChange={() => onChange(null)} /> <span>{all}</span>
      </label>
      <label className="pa-radio">
        <input type="radio" checked={value !== null} onChange={() => onChange([])} /> <span>{only}</span>
      </label>
      {value && <CheckList options={options} value={value} onChange={onChange} label={title} />}
      {value?.length === 0 && <p className="pa-warn">{none}</p>}
    </fieldset>
  );
}
