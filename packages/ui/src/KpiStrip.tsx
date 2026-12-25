import Link from 'next/link';
import { Icon, type IconName } from './Icon';

/**
 * Headline numbers. Each can say what it means (tone), add one short line of context (hint), show
 * an icon, and open the page behind the number (href), so a manager goes from "5 overdue" to the
 * five items in one click.
 *  - hivis: needs attention (overtime, waiting, overdue)
 *  - bad:   something is wrong (rejected, failed)
 *  - ok:    good news (approved, on time)
 */
export type KpiTone = 'hivis' | 'bad' | 'ok' | 'steel';
export interface KpiItem {
  value: string;
  label: string;
  tone?: KpiTone;
  hint?: string;
  href?: string;
  icon?: IconName;
  /** This period against the one before; more is better unless goodWhen says down. */
  change?: { now: number; before: number; goodWhen?: 'up' | 'down'; since?: string };
  /** The last days or months, oldest first: drawn as small bars at the foot of the square. */
  spark?: number[];
  /** How far along, 0 to 1. */
  bar?: number;
}

function Change({ now, before, goodWhen = 'up', since = 'last month' }: NonNullable<KpiItem['change']>) {
  if (now === before) return <div className="o-kpi-chg">Same as {since}</div>;
  const up = now > before;
  return (
    <div className={`o-kpi-chg ${up === (goodWhen === 'up') ? 'good' : 'poor'}`}>
      {up ? '▲' : '▼'} {before ? `${Math.round((Math.abs(now - before) / Math.abs(before)) * 100)}%` : now} <span>vs {since}</span>
    </div>
  );
}

/** Long amounts get smaller type, so they stay on one line inside the square. */
export const fit = (v: string) => (v.length > 11 ? ' long' : v.length > 8 ? ' mid' : '');

export function KpiStrip({ items }: { items: KpiItem[] }) {
  return (
    <div className="o-kpis">
      {items.map((k) => {
        const body = (
          <>
            {k.icon && (
              <span className={`o-kpi-ico ${k.tone ?? ''}`} aria-hidden>
                <Icon name={k.icon} size={16} />
              </span>
            )}
            <div className={`v ${k.tone ?? ''}${fit(k.value)}`}>{k.value}</div>
            <div className="l">{k.label}</div>
            {k.hint && <div className="h">{k.hint}</div>}
            {k.change && <Change {...k.change} />}
            {k.spark?.some((n) => n > 0) && (
              <span className="o-kpi-spark" aria-hidden>
                {k.spark.map((n, i) => (
                  <i key={i} style={{ height: `${Math.max(6, (n / Math.max(...k.spark!)) * 100)}%` }} />
                ))}
              </span>
            )}
            {k.bar !== undefined && (
              <span className="o-kpi-bar" aria-hidden>
                <i style={{ width: `${Math.min(100, Math.max(0, k.bar * 100))}%` }} />
              </span>
            )}
          </>
        );
        const cls = `o-kpi${k.tone ? ` t-${k.tone}` : ''}${k.href ? ' link' : ''}`;
        return k.href ? (
          <Link className={cls} key={k.label} href={k.href} aria-label={`${k.value} ${k.label}${k.hint ? `, ${k.hint}` : ''}. Open`}>
            {body}
          </Link>
        ) : (
          <div className={cls} key={k.label}>
            {body}
          </div>
        );
      })}
    </div>
  );
}
