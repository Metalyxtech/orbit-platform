'use client';
import { useState } from 'react';
import { Button } from '@orbit/ui';
import { fmtQty } from '../config';
import { nearStock, sameStock, type StockChoice } from '../stock-match';

// Picking a work order's material: from the store's stock list, so the store finds it and issues it.
// "Other item" is only for material the store has never held (Purchase buys it). A typed name that
// looks like a stock item ("MS Plate 10mm" for "MS plate 10 mm") asks first: use the stock item, or
// confirm it is a different one.

export interface PickedLine {
  item: string;
  unit: string;
  /** A new item (not in the store) whose name looks like a stock item, confirmed as different. */
  different?: boolean;
}

const OTHER = '__other';

const held = (c: StockChoice) =>
  [c.production !== null ? `${fmtQty(c.production)} ${c.unit} here` : null, c.main !== null ? `${fmtQty(c.main)} ${c.unit} main store` : null].filter(Boolean).join(' · ');

/** True while a typed new item still looks like a stock item and has not been confirmed. */
export function needsCheck(choices: StockChoice[], l: PickedLine) {
  return !!l.item.trim() && !sameStock(choices, l.item) && !l.different && nearStock(choices, l.item).length > 0;
}

export function StockPick({
  line,
  choices,
  onChange,
  label,
  disabled = false,
}: {
  line: PickedLine;
  choices: StockChoice[];
  onChange: (l: PickedLine) => void;
  label: string;
  disabled?: boolean;
}) {
  const stock = sameStock(choices, line.item);
  const [other, setOther] = useState(!!line.item.trim() && !stock);
  const near = other && !stock ? nearStock(choices, line.item) : [];
  const use = (c: StockChoice) => (setOther(false), onChange({ item: c.name, unit: c.unit }));
  const inStock = choices.filter((c) => (c.production ?? 0) + (c.main ?? 0) > 0);
  const empty = choices.filter((c) => (c.production ?? 0) + (c.main ?? 0) <= 0);

  return (
    <span className="o-stockpick">
      <select
        className="o-select"
        aria-label={label}
        disabled={disabled}
        value={other ? OTHER : (stock?.name ?? '')}
        onChange={(e) => {
          if (e.target.value === OTHER) {
            setOther(true);
            onChange({ item: '', unit: line.unit });
            return;
          }
          const c = choices.find((x) => x.name === e.target.value);
          if (c) use(c);
          else (setOther(false), onChange({ item: '', unit: line.unit }));
        }}
      >
        <option value="">{choices.length ? 'Choose from store stock…' : 'Nothing in the store yet'}</option>
        {inStock.length > 0 && (
          <optgroup label="In stock">
            {inStock.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} ({held(c)})
              </option>
            ))}
          </optgroup>
        )}
        {empty.length > 0 && (
          <optgroup label="Store item, none in stock now">
            {empty.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} ({c.unit})
              </option>
            ))}
          </optgroup>
        )}
        <option value={OTHER}>Other item, not in the store (to buy)…</option>
      </select>
      {other && (
        <input
          className="o-input"
          value={line.item}
          autoFocus={!line.item}
          disabled={disabled}
          maxLength={200}
          placeholder="New item name, e.g. MS plate 12 mm"
          aria-label={`${label}: new item name`}
          onChange={(e) => {
            const hit = sameStock(choices, e.target.value);
            // Typed exactly a stock item (other case or spacing): it becomes that item.
            if (hit) use(hit);
            else onChange({ item: e.target.value, unit: line.unit });
          }}
        />
      )}
      {near.length > 0 && !line.different && (
        <span className="o-stockpick-near" role="alert">
          <span>Looks like an item already in the store. Use it, or the store will treat this as new material to buy:</span>
          <span className="o-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {near.map((c) => (
              <Button key={c.name} size="small" variant="primary" onClick={() => use(c)}>
                Use {c.name}
              </Button>
            ))}
            <Button size="small" onClick={() => onChange({ ...line, different: true })}>
              No, a different item
            </Button>
          </span>
        </span>
      )}
      {other && line.item.trim() && (near.length === 0 || line.different) && <span className="o-stockpick-new">New item: not in the store, to be bought</span>}
    </span>
  );
}
