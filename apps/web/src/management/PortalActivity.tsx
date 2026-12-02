import Link from 'next/link';
import { query } from '@orbit/core/next';
import { Icon, KpiStrip, menuIcon } from '@orbit/ui';
import { listChanges } from '@/history';
import { inboxItems } from '@/inbox';
import { portalNavItems } from '@/portal-nav';
import { portalRolesFor } from '@/portal-role';
import { portalModules } from '@/portals';
import { companyGlance, portalColor } from './glance';
import { portalInfo } from './PortalCards';

// One portal's page in the Management workspace: everything waiting for you in it, its numbers,
// what happened in it lately (who did what, when) and its main pages, so a GM picks a portal card
// and has the whole portal in front of them.

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} d ago` : new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

export async function PortalActivity({ portal }: { portal: string }) {
  const mod = portalModules[portal];
  const name = mod.manifest.name;
  const d = await query(async (tx, ctx) => {
    const waiting = (await inboxItems(tx, ctx)).filter((i) => i.portal === name);
    const glance = (await companyGlance(tx, ctx, [portal])).rows[0];
    let changes: Awaited<ReturnType<typeof listChanges>> = [];
    try {
      changes = (await tx.transaction((sp) => listChanges(sp, ctx))).filter((c) => c.area === name).slice(0, 15);
    } catch {
      /* change history not available for this role */
    }
    const role = (await portalRolesFor(tx, ctx, [portal]))[portal] ?? null;
    const pages = portalNavItems(portal, ctx, {}, role).filter((n) => n.section === 'main' && n.href !== `/${portal}`).slice(0, 4);
    return { waiting, glance, changes, pages };
  });
  const info = portalInfo(portal);
  const urgent = d.waiting.filter((w) => w.urgent).length;
  const g = d.glance;
  return (
    <div className="o-stack" style={{ gap: 16 }}>
      <section className="o-phero" style={{ ['--pc' as string]: portalColor(portal) }}>
        <span className="o-phero-ico" aria-hidden>
          <Icon name={info.icon} size={24} />
        </span>
        <div>
          <h1>{name}</h1>
          <p>{info.tagline}</p>
        </div>
        <div className="o-phero-actions">
          {d.pages.map((p) => (
            <Link key={p.href} className="o-btn small" href={p.href}>
              {p.label}
            </Link>
          ))}
          <Link className="o-btn small primary" href={`/${portal}`}>
            Open {name} <Icon name="right" size={13} />
          </Link>
        </div>
      </section>

      <KpiStrip
        items={[
          { value: String(d.waiting.length), label: 'Waiting for you', icon: 'inbox', tone: d.waiting.length ? 'hivis' : 'ok', hint: urgent ? `${urgent} need action now` : d.waiting.length ? 'Oldest first' : 'Up to date' },
          { value: g ? String(g.open) : '–', label: g ? `${g.unit[0].toUpperCase()}${g.unit.slice(1)}` : 'Open work', icon: 'folder', tone: 'steel' },
          { value: g ? String(g.late) : '–', label: 'Past their date', icon: 'clock', tone: g?.late ? 'bad' : 'ok', hint: g?.late ? 'Follow up first' : 'All on time' },
          { value: g ? String(g.months.at(-1) ?? 0) : '–', label: 'New this month', icon: 'trend' },
        ]}
      />

      <div className="o-half">
        <div className="o-panel flush">
          <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
            <h2>Waiting for your approval {d.waiting.length ? <span className="o-badge">{d.waiting.length}</span> : null}</h2>
          </div>
          {d.waiting.length ? (
            <ul className="o-wait">
              {d.waiting.slice(0, 12).map((w) => (
                <li key={w.id}>
                  <Link href={w.href}>
                    <span>
                      <span className="t">{w.title}</span>
                      {w.detail && <span className="d">{w.detail}</span>}
                    </span>
                    {w.urgent && <span className="o-chip hivis">Needs action</span>}
                    <span className="go">
                      <Icon name="right" size={14} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="faint" style={{ padding: '4px 16px 16px', margin: 0 }}>
              Nothing waiting for you in {name}. You are up to date.
            </p>
          )}
          {d.waiting.length > 12 && (
            <p style={{ padding: '8px 16px', margin: 0, fontSize: 12.5 }}>
              <Link href="/manage/approvals">All {d.waiting.length} in My approvals</Link>
            </p>
          )}
        </div>
        <div className="o-panel flush">
          <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
            <h2>Recent activity</h2>
            <Link className="o-btn small" href="/manage/company/history">
              Full history
            </Link>
          </div>
          {d.changes.length ? (
            <ul className="o-feed">
              {d.changes.map((c) => (
                <li key={c.id}>
                  <span className="o-feed-ico" aria-hidden>
                    <Icon name={menuIcon(c.label)} size={14} />
                  </span>
                  <div>
                    <strong>{c.label}</strong>
                    <div className="who">
                      {c.who}
                      {c.whoTitle ? ` · ${c.whoTitle}` : ''}
                    </div>
                    {c.details.length > 0 && <div className="det">{c.details.slice(0, 2).join(' · ')}</div>}
                  </div>
                  <time dateTime={c.at} title={new Date(c.at).toLocaleString('en-GB')}>
                    {ago(c.at)}
                  </time>
                </li>
              ))}
            </ul>
          ) : (
            <p className="faint" style={{ padding: '4px 16px 16px', margin: 0 }}>
              No recorded activity in {name} yet.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
