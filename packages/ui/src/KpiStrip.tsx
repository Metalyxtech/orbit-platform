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
