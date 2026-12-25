import { fit } from './KpiStrip';

/**
 * Grouped columns (for example ordered vs requested per month). Built from plain HTML bars, so the
 * labels stay readable however narrow the card is (an SVG scaled down shrinks its text too).
 * Each bar shows its exact value on hover and to screen readers.
 */
export function ColumnChart({
  points,
  series,
  height = 200,
  format = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 0 }),
}: {
  points: { label: string; values: number[] }[];
  series: { name: string; color: string }[];
  height?: number;
  format?: (v: number) => string;
}) {
  const max = Math.max(1, ...points.flatMap((p) => p.values));
  if (points.every((p) => p.values.every((v) => v === 0))) return <div className="o-empty">Nothing to show for this period.</div>;
  const summary = points.map((p) => `${p.label}: ${series.map((s, j) => `${s.name} ${format(p.values[j] ?? 0)}`).join(', ')}`).join('; ');
  return (
    <div>
      <div className="o-legend" style={{ marginBottom: 6 }}>
        {series.map((s) => (
          <span key={s.name}>
            <i style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </div>
      <div className="o-colchart" role="img" aria-label={summary} style={{ height }}>
        {points.map((p) => (
          <div className="o-colchart-g" key={p.label}>
            <div className="o-colchart-bars">
              {p.values.map((v, j) => (
                <div className="o-colchart-bar" key={j} title={`${p.label} · ${series[j].name}: ${format(v)}`}>
                  {v > 0 && <span className="o-colchart-v">{format(v)}</span>}
                  <i style={{ height: `${(v / max) * 100}%`, background: series[j].color, minHeight: v > 0 ? 2 : 0 }} />
                </div>
              ))}
            </div>
            <span className="o-colchart-l">{p.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Headline numbers with the change against the previous period. */
export function CompareKpis({
  items,
}: {
  items: { label: string; value: string; now: number; before: number | null; goodWhen?: 'up' | 'down'; note?: string }[];
}) {
  return (
    <div className="o-kpis o-cmp">
      {items.map((k) => {
        const diff = k.before == null ? 0 : k.now - k.before;
        const pct = k.before ? Math.round((diff / Math.abs(k.before)) * 100) : k.now ? 100 : 0;
        const good = diff === 0 || k.before == null ? null : (diff > 0) === ((k.goodWhen ?? 'up') === 'up');
        return (
          <div className="o-kpi" key={k.label}>
            <div className={`v${fit(k.value)}`}>{k.value}</div>
            <div className="l">{k.label}</div>
            <div className={`o-delta ${good === null ? '' : good ? 'up' : 'down'}`}>
              {k.before == null ? (k.note ?? '') : diff === 0 ? 'Same as last month' : `${diff > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs last month`}
              {k.before != null && k.note ? ` · ${k.note}` : ''}
            </div>
          </div>
        );
      })}
    </div>
  );
}
