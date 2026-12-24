import Link from 'next/link';
import { Icon, type IconName } from '@orbit/ui';
import { portalColor, type PortalGlance } from './glance';

// The company's portals as cards on the Management overview. Each card says what the portal is
// for, what waits for you there, how much is open and late, and how much new work came in over six
// months; the whole card opens the portal's approvals and activity page.

export const PORTAL_INFO: Record<string, { icon: IconName; tagline: string }> = {
  timesheet: { icon: 'calendar', tagline: 'Hours, overtime and crew approvals' },
  procurement: { icon: 'cart', tagline: 'Requisitions, orders, stock and receipts' },
  sales: { icon: 'trend', tagline: 'Enquiries, quotations, orders and payments' },
  production: { icon: 'wrench', tagline: 'Work orders, shop floor and store' },
  quality: { icon: 'badge', tagline: 'Inspections and final approvals' },
  hr: { icon: 'team', tagline: 'People, leave and attendance' },
  estatedesk: { icon: 'building', tagline: 'Leads, units, bookings and payments' },
};
export const portalInfo = (p: string) => PORTAL_INFO[p] ?? { icon: 'puzzle' as IconName, tagline: 'Your own process' };

export type PortalCardData = { portal: string; name: string; href: string; waiting: number; urgent: number; glance?: PortalGlance };

/** Six months of new work as a small area line (no axis: the trend at a glance). */
function Spark({ values, color }: { values: number[]; color: string }) {
  const w = 120;
  const h = 34;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => [(i / Math.max(1, values.length - 1)) * w, h - 3 - (v / max) * (h - 8)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return (
    <svg className="o-pcard-spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden preserveAspectRatio="none">
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={color} opacity={0.12} />
      <path d={line} fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts.at(-1)![0]} cy={pts.at(-1)![1]} r={2.6} fill={color} />
    </svg>
  );
}

export function PortalCards({ cards }: { cards: PortalCardData[] }) {
  if (!cards.length) return null;
  return (
    <section aria-labelledby="pcards-title" className="o-stack" style={{ gap: 12 }}>
      <div className="o-sec-title">
        <h2 id="pcards-title">Your portals</h2>
        <span className="rule" />
        <span className="faint" style={{ fontSize: 12 }}>
          Open a portal for its approvals and activity
        </span>
      </div>
      <div className="o-pcards">
        {cards.map((c) => {
          const info = portalInfo(c.portal);
          const color = portalColor(c.portal);
          const g = c.glance;
          const status = c.waiting ? (c.urgent ? `${c.urgent} need action now` : `${c.waiting} waiting for you`) : g?.late ? `${g.late} past their date` : 'All clear';
          const tone = c.urgent || g?.late ? 'hot' : c.waiting ? 'warm' : 'ok';
          return (
            <Link key={c.portal} href={c.href} className="o-pcard" style={{ ['--pc' as string]: color }} aria-label={`${c.name}: ${status}. Open approvals and activity`}>
              <div className="o-pcard-head">
                <span className="o-pcard-ico" aria-hidden>
                  <Icon name={info.icon} size={20} />
                </span>
                <div className="o-pcard-name">
                  <strong>{c.name}</strong>
                  <span>{info.tagline}</span>
                </div>
                {c.waiting > 0 && <span className="o-pcard-badge">{c.waiting}</span>}
              </div>
              <dl className="o-pcard-stats">
                <div>
                  <dt>Waiting for you</dt>
                  <dd className={c.waiting ? 'warm' : ''}>{c.waiting}</dd>
                </div>
                <div>
                  <dt>Open</dt>
                  <dd>{g ? g.open : '–'}</dd>
                </div>
                <div>
                  <dt>Late</dt>
                  <dd className={g?.late ? 'hot' : ''}>{g ? g.late : '–'}</dd>
                </div>
              </dl>
              <div className="o-pcard-trend">
                {g ? (
                  <>
                    <Spark values={g.months} color={color} />
                    <span>
                      <b>{g.months.at(-1) ?? 0}</b> new this month
                      <small>{g.open} {g.unit} · 6-month trend</small>
                    </span>
                  </>
                ) : (
                  <span className="faint">Approvals and activity in one place</span>
                )}
              </div>
              <div className={`o-pcard-foot ${tone}`}>
                <span className="o-pcard-dot" aria-hidden />
                <span>{status}</span>
                <span className="o-pcard-go">
                  Open <Icon name="right" size={14} />
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
