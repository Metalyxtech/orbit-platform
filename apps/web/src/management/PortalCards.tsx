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
};
export const portalInfo = (p: string) => PORTAL_INFO[p] ?? { icon: 'puzzle' as IconName, tagline: 'Your own process' };

export type PortalCardData = {
  portal: string;
  name: string;
  href: string;
  waiting: number;
  urgent: number;
  glance?: PortalGlance;
  /** The first things waiting for you in this portal, shown inside the card. */
  tasks?: { id: string; title: string; href: string; urgent?: boolean }[];
};

/** Six months of new work as a small area line (no axis: the trend at a glance). */
function Spark({ values, color }: { values: number[]; color: string }) {
  const w = 84;
  const h = 26;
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
    <section aria-labelledby="pcards-title" className="o-stack" style={{ gap: 10 }}>
      <div className="o-sec-title">
        <h2 id="pcards-title">Your portals</h2>
        <span className="rule" />
        <span className="faint" style={{ fontSize: 12 }}>
          Click a card for its approvals and activity
        </span>
      </div>
      <div className="o-pcards">
        {cards.map((c) => {
          const info = portalInfo(c.portal);
          const color = portalColor(c.portal);
          const g = c.glance;
          const status = c.waiting ? (c.urgent ? `${c.urgent} need action now` : `${c.waiting} waiting for you`) : g?.late ? `${g.late} past their date` : 'All clear';
          const tone = c.urgent || g?.late ? 'hot' : c.waiting ? 'warm' : 'ok';
          const tasks = (c.tasks ?? []).slice(0, 2);
          return (
            <article key={c.portal} className="o-pcard" style={{ ['--pc' as string]: color }}>
              <div className="o-pcard-head">
                <span className="o-pcard-ico" aria-hidden>
                  <Icon name={info.icon} size={16} />
                </span>
                <div className="o-pcard-name">
                  {/* The whole card opens the portal page (the link stretches over the card). */}
                  <Link href={c.href} className="o-pcard-link" aria-label={`${c.name}: ${status}. Open approvals and activity`}>
                    {c.name}
                  </Link>
                  <span>{info.tagline}</span>
                </div>
                {c.waiting > 0 && <span className="o-pcard-badge">{c.waiting}</span>}
              </div>
              <dl className="o-pcard-stats">
                <div>
                  <dt>Waiting</dt>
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
              {g && (
                <div className="o-pcard-trend" title={`New work per month, last 6 months: ${g.months.join(', ')}`}>
                  <Spark values={g.months} color={color} />
                  <span>
                    <b>{g.months.at(-1) ?? 0}</b> new this month
                  </span>
                </div>
              )}
              {tasks.length > 0 && (
                <ul className="o-pcard-tasks" aria-label={`Waiting for you in ${c.name}`}>
                  {tasks.map((t) => (
                    <li key={t.id}>
                      <Link href={t.href}>
                        {t.urgent && <i aria-label="Needs action" />}
                        <span>{t.title}</span>
                      </Link>
                    </li>
                  ))}
                  {c.waiting > tasks.length && <li className="more">+{c.waiting - tasks.length} more</li>}
                </ul>
              )}
              <div className={`o-pcard-foot ${tone}`}>
                <span className="o-pcard-dot" aria-hidden />
                <span>{status}</span>
                <span className="o-pcard-go" aria-hidden>
                  Open <Icon name="right" size={12} />
                </span>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/** Small cards for a list on the overview (waiting tasks, messages): one line each, easy to scan. */
export function MiniCards({ items, empty }: { items: { id: string; href: string; title: string; sub?: string; tag?: string; color?: string; hot?: boolean; unread?: boolean }[]; empty: string }) {
  if (!items.length) return <p className="faint" style={{ margin: '4px 2px', fontSize: 13 }}>{empty}</p>;
  return (
    <ul className="o-minis">
      {items.map((i) => (
        <li key={i.id} style={{ ['--mc' as string]: i.color ?? 'var(--steel)' }} className={i.hot ? 'hot' : i.unread ? 'unread' : undefined}>
          <Link href={i.href}>
            {i.tag && <span className="o-mini-tag">{i.tag}</span>}
            <span className="o-mini-t">{i.title}</span>
            {i.sub && <span className="o-mini-s">{i.sub}</span>}
            {i.hot && <span className="o-chip hivis">Needs action</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
