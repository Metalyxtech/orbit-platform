/**
 * Weekly columns, regular stacked under overtime, with the total on top. Built from plain HTML bars,
 * so labels stay readable in a narrow card; each week shows its numbers on hover and to screen readers.
 */
export function TrendChart({ points, height = 180 }: { points: { label: string; regular: number; overtime: number }[]; height?: number }) {
  const max = Math.max(1, ...points.map((p) => p.regular + p.overtime));
  const h = (n: number) => `${(n / max) * 100}%`;
  const summary = points.map((p) => `${p.label}: ${p.regular.toFixed(0)} h regular, ${p.overtime.toFixed(0)} h overtime`).join('; ');
  return (
    <div className={`o-colchart o-trend${points.length > 8 ? ' dense' : ''}`} role="img" aria-label={`Hours per week. ${summary}`} style={{ height }}>
      {points.map((p) => {
        const total = p.regular + p.overtime;
        return (
          <div className="o-colchart-g" key={p.label} title={`${p.label}: ${p.regular.toFixed(1)} h regular${p.overtime ? `, ${p.overtime.toFixed(1)} h overtime` : ''}`}>
            <div className="o-colchart-bars">
              <div className="o-colchart-bar">
                {total > 0 && <span className="o-colchart-v">{total.toFixed(0)}</span>}
                {p.overtime > 0 && <i className="ot" style={{ height: h(p.overtime) }} />}
                <i style={{ height: h(p.regular), background: 'var(--steel)', minHeight: p.regular > 0 ? 2 : 0 }} />
              </div>
            </div>
            {/* Many weeks in a narrow card: just the week number ("W44" → "44"); the full label is in the tooltip. */}
            <span className="o-colchart-l">{points.length > 8 ? p.label.replace(/^\D+/, '') || p.label : p.label}</span>
          </div>
        );
      })}
    </div>
  );
}
