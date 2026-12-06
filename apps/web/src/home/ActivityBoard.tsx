import Link from 'next/link';
import { Icon, menuIcon, type IconName } from '@orbit/ui';
import { portalColor } from '../management/glance';
import { portalInfo } from '../management/PortalCards';
import type { PortalBoard } from './activities';
import { PortalTiles, type Tile } from './PortalTiles';

// Icons for activities the shared menu icons do not cover; everything else uses menuIcon.
const ICONS: Record<string, IconName> = {
  Overtime: 'clock',
  Roster: 'team',
  'My HR': 'user',
  Attendance: 'calendar',
  Employees: 'team',
  'Leave approvals': 'check',
  'Trade forms': 'file',
  'Issue and dispatch': 'truck',
  'Material received': 'box',
  'Shop-floor board': 'grid',
  'Output log': 'chart',
  'Final reports': 'file',
  Inspections: 'badge',
  'New inspection': 'plus',
  Targets: 'target',
  Pipeline: 'trend',
  'Import opening stock': 'download',
};
const iconFor = (label: string): IconName => ICONS[label] ?? (menuIcon(label) === 'dot' ? 'right' : menuIcon(label));

/** One portal as a card: its name, the person's role there, what waits, and a small card per activity. */
export function ActivityBoard({ board, tr }: { board: PortalBoard; tr: (s: string) => string }) {
  const info = portalInfo(board.id);
  const status = board.urgent ? `${board.urgent} need action now` : board.waiting ? `${board.waiting} waiting for you` : 'All clear';
  const tone = board.urgent ? 'hot' : board.waiting ? 'warm' : 'ok';
  return (
    <section className="o-actboard" style={{ ['--pc' as string]: portalColor(board.id) }} aria-labelledby={`ab-${board.id}`}>
      <header className="o-actboard-head">
        <span className="o-actboard-ico" aria-hidden>
          <Icon name={info.icon} size={20} />
        </span>
        <div className="o-actboard-title">
          <h2 id={`ab-${board.id}`}>{board.name}</h2>
          <span>
            {board.roleName} · {info.tagline}
          </span>
        </div>
        <span className={`o-actboard-status ${tone}`}>{status}</span>
        <Link className="o-btn small" href={`/${board.id}`}>
          Open {board.name}
        </Link>
      </header>
      <div className="o-actgrid">
        {board.activities.map((a) => (
          <Link key={a.href} href={a.href} className={`o-act${a.primary ? ' primary' : ''}`}>
            <span className="o-act-ico" aria-hidden>
              <Icon name={iconFor(a.label)} size={17} />
            </span>
            <span className="o-act-text">
              <strong>{tr(a.label)}</strong>
              {a.hint && <small>{a.hint}</small>}
            </span>
            {a.badge > 0 && <span className="o-badge">{a.badge}</span>}
          </Link>
        ))}
      </div>
    </section>
  );
}

/** Company admin pages as small cards (People, Billing, Role names, each portal's settings...). */
export function AdminBoard({ groups }: { groups: { group: string; items: { href: string; label: string }[] }[] }) {
  if (!groups.length) return null;
  return (
    <section className="o-actboard admin" aria-labelledby="ab-admin">
      <header className="o-actboard-head">
        <span className="o-actboard-ico" aria-hidden>
          <Icon name="sliders" size={20} />
        </span>
        <div className="o-actboard-title">
          <h2 id="ab-admin">Company admin</h2>
          <span>People, billing, role names and each portal’s settings</span>
        </div>
      </header>
      {groups.map((g) => (
        <div key={g.group} className="o-actgroup">
          <h3>{g.group === 'Company' ? 'Company' : `${g.group} settings`}</h3>
          <div className="o-actgrid">
            {g.items.map((a) => (
              <Link key={a.href} href={a.href} className="o-act">
                <span className="o-act-ico" aria-hidden>
                  <Icon name={iconFor(a.label)} size={17} />
                </span>
                <span className="o-act-text">
                  <strong>{a.label}</strong>
                </span>
              </Link>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

/** "Your activities" as one box per portal (plus Company admin); tapping a box opens its activities. */
export function ActivityTiles({ boards, admin, tr }: { boards: PortalBoard[]; admin: { group: string; items: { href: string; label: string }[] }[]; tr: (s: string) => string }) {
  const tiles: Tile[] = boards.map((b) => {
    const info = portalInfo(b.id);
    return {
      id: b.id,
      name: b.name,
      sub: `${b.roleName} · ${info.tagline}`,
      icon: info.icon,
      color: portalColor(b.id),
      status: b.urgent ? `${b.urgent} need action now` : b.waiting ? `${b.waiting} waiting for you` : 'All clear',
      tone: b.urgent ? 'hot' : b.waiting ? 'warm' : 'ok',
      waiting: b.urgent || b.waiting,
      open: { href: `/${b.id}`, label: `Open ${b.name}` },
      groups: [{ title: null, items: b.activities.map((a) => ({ ...a, label: tr(a.label), icon: iconFor(a.label) })) }],
    };
  });
  if (admin.length)
    tiles.push({
      id: 'admin',
      name: 'Company admin',
      sub: 'People, billing, role names and each portal’s settings',
      icon: 'sliders',
      color: '#4b5868',
      status: '',
      tone: 'none',
      waiting: 0,
      groups: admin.map((g) => ({
        title: g.group === 'Company' ? 'Company' : `${g.group} settings`,
        items: g.items.map((a) => ({ href: a.href, label: a.label, hint: '', badge: 0, primary: false, icon: iconFor(a.label) })),
      })),
    });
  return <PortalTiles tiles={tiles} />;
}
