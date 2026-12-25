import Link from 'next/link';
import type { CostReport } from '@orbit/core/costing';
import { Icon, KpiStrip, StackedBarChart, type KpiItem } from '@orbit/ui';
import { COST_SERIES, moneyFmt, shortMoneyFmt } from './format';

/** GM overview: project costs at a glance (labour, purchase, manager, other), with what is still missing. */
export function CostPanel({ report, full = false }: { report: CostReport; full?: boolean }) {
  const m = moneyFmt(report.currency);
  const s = shortMoneyFmt(report.currency);
  const t = report.totals;
  const costed = report.projects.filter((p) => p.total > 0);
  const margin = t.orderValue > 0 ? t.orderValue - report.projects.filter((p) => p.orderValue != null).reduce((a, p) => a + p.total, 0) : null;
  const pendingHref = full ? '#pending' : '/manage/costs#pending';
  const tiles: KpiItem[] = [
    { value: m(t.total), label: 'Total cost booked', hint: `${costed.length} project${costed.length === 1 ? '' : 's'}`, icon: 'chart', tone: 'steel', href: full ? undefined : '/manage/costs' },
    { value: m(t.labour), icon: 'team', label: 'Labour', hint: 'Locked timesheets × cost per hour' },
    { value: m(t.purchase), icon: 'cart', label: 'Purchase', hint: 'Purchase orders and main store stock, before tax' },
    { value: m(t.material), icon: 'box', label: 'Production material', hint: 'Issued to work orders × cost per unit' },
    { value: m(t.manager + t.other), icon: 'team', label: 'Manager and other costs', hint: 'Added by the GM' },
    ...(margin != null ? [{ value: m(margin), icon: 'trend' as const, label: 'Margin on orders', tone: (margin < 0 ? 'bad' : 'ok') as KpiItem['tone'], hint: `Order value ${m(t.orderValue)}` }] : []),
    { value: String(t.pending), icon: 'inbox', label: 'Items pending', tone: t.pending ? 'hivis' : 'ok', hint: t.pending ? 'Costs still to add' : 'Nothing missing', href: pendingHref },
  ];
  return (
    <section className="o-stack" style={{ gap: 12 }} aria-label="Project costs">
      {!full && (
        <div className="o-sec-title">
          <span className="o-sec-ico" aria-hidden>
            <Icon name="chart" size={16} />
          </span>
          <h2>Project costs</h2>
          <span className="rule" />
          <Link className="o-btn small" href="/manage/costs">
            Open report
          </Link>
        </div>
      )}
      <KpiStrip items={tiles} />
      <div className={full ? 'o-panel' : 'o-half'}>
        <div className="o-panel">
          <div className="o-panel-head">
            <h2>Cost by project</h2>
          </div>
          <StackedBarChart
            rows={costed.map((p) => ({
              label: p.code,
              detail: p.orderValue != null ? `of ${s(p.orderValue)} order` : p.name,
              parts: COST_SERIES.map((x) => p[x.key]),
            }))}
            series={COST_SERIES.map((x) => ({ name: x.name, color: x.color }))}
            format={s}
            max={full ? 40 : 8}
          />
        </div>
        {!full && (
          <div className="o-panel">
            <div className="o-panel-head">
              <h2>Still to add {t.pending ? <span className="o-badge">{t.pending}</span> : null}</h2>
              <Link className="o-btn small" href="/manage/costs#pending">
                Complete
              </Link>
            </div>
            {t.pending === 0 ? (
              <p className="muted" style={{ fontSize: 13 }}>
                Every project cost is complete.
              </p>
            ) : (
              <ul style={{ fontSize: 13, margin: 0, paddingLeft: 18 }}>
                {report.projects
                  .flatMap((p) => p.pending.map((x) => ({ p, x })))
                  .slice(0, 6)
                  .map(({ p, x }, i) => (
                    <li key={i} style={{ marginBottom: 4 }}>
                      <strong>{p.code}</strong> {x.text}
                    </li>
                  ))}
              </ul>
            )}
            {report.unlinkedPurchase > 0 && (
              <p className="faint" style={{ fontSize: 12, marginTop: 8 }}>
                {m(report.unlinkedPurchase)} of purchase orders are not tied to a project (general stores) and are not in these totals.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
