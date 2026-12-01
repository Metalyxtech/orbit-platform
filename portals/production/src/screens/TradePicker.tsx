'use client';
import type { Industry } from '@orbit/core';
import { tradeGroups } from '../trades';

/**
 * Choose the trade forms a company works in: any mix, from its own operation type and the other
 * (for example structural steel + rebar, or fabrication + machining). Used in Production settings
 * (company admin) and on the Super Admin company page.
 */
export function TradePicker({ own, value, onChange, disabled }: { own: Industry; value: string[]; onChange: (next: string[]) => void; disabled?: boolean }) {
  const toggle = (id: string, on: boolean) => onChange(on ? [...new Set([...value, id])] : value.filter((x) => x !== id));
  // Names kept here: this runs in the browser, and the core module with them also loads the database.
  const name = (t: Industry) => (t === 'production' ? 'Production' : 'Manufacturing');
  return (
    <div className="o-trade-picker">
      {tradeGroups(own).map((g) => {
        const picked = g.trades.filter((t) => value.includes(t.id)).length;
        return (
          <fieldset key={g.type} className="o-trade-group">
            <legend>
              {name(g.type)} {g.type === own ? <span className="faint">· your company type</span> : <span className="faint">· if you also do this kind of work</span>}
              {picked > 0 && <span className="o-chip steel" style={{ marginLeft: 8 }}>{picked} chosen</span>}
            </legend>
            <div className="o-trade-list">
              {g.trades.map((t) => (
                <label key={t.id} className={`o-trade${value.includes(t.id) ? ' on' : ''}`}>
                  <input type="checkbox" disabled={disabled} checked={value.includes(t.id)} onChange={(e) => toggle(t.id, e.target.checked)} />
                  <span>
                    <strong>{t.name}</strong>
                    <span className="faint">{t.detail}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
      <p className="faint" style={{ fontSize: 12, margin: 0 }}>
        {value.length
          ? `${value.length} trade ${value.length === 1 ? 'form' : 'forms'} chosen. Work orders, trade forms and reports offer only these.`
          : `None chosen: every ${name(own)} trade is offered. Tick the ones you work in to keep the list short.`}
      </p>
    </div>
  );
}
