import Link from 'next/link';
import { query } from '@orbit/core/next';
import { Icon, menuIcon, type IconName } from '@orbit/ui';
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
    const pages = portalNavItems(portal, ctx, {}, role).filter((n) => n.section === 'main');
    return { waiting, glance, changes, pages };
  });
  const info = portalInfo(portal);
  const urgent = d.waiting.filter((w) => w.urgent).length;
  const g = d.glance;
  const color = portalColor(portal);
  const stats: { label: string; value: string; hint: string; icon: IconName; tone: string; href?: string }[] = [
    { label: 'Waiting for you', value: String(d.waiting.length), hint: urgent ? `${urgent} need action now` : d.waiting.length ? 'Oldest first' : 'Up to date', icon: 'inbox', tone: urgent ? 'hot' : d.waiting.length ? 'warm' : 'ok' },
    { label: g ? `${g.unit[0].toUpperCase()}${g.unit.slice(1)}` : 'Open work', value: g ? String(g.open) : '–', hint: 'Open now', icon: 'folder', tone: 'steel' },
    { label: 'Past their date', value: g ? String(g.late) : '–', hint: g?.late ? 'Follow up first' : 'All on time', icon: 'clock', tone: g?.late ? 'hot' : 'ok' },
    { label: 'New this month', value: g ? String(g.months.at(-1) ?? 0) : '–', hint: g ? `Last 6 months: ${g.months.join(' · ')}` : 'Not tracked', icon: 'trend', tone: 'steel' },
  ];
  return (
    <div className="o-stack o-pact" style={{ gap: 18, ['--pc' as string]: color }}>
      <section className="o-phero" style={{ ['--pc' as string]: color }}>
        <span className="o-phero-ico" aria-hidden>
          <Icon name={info.icon} size={24} />
        </span>
        <div>
          <h1>{name}</h1>
          <p>{info.tagline}</p>
        </div>
        <div className="o-phero-actions">
          <Link className="o-btn small primary" href={`/${portal}`}>
            Open {name} <Icon name="right" size={13} />
          </Link>
        </div>
      </section>

      {/* Numbers, one small card each. */}
      <div className="o-scards">
        {stats.map((st) => (
          <div key={st.label} className={`o-scard stat ${st.tone}`}>
            <span className="o-scard-ico" aria-hidden>
              <Icon name={st.icon} size={15} />
            </span>
            <b>{st.value}</b>
            <strong>{st.label}</strong>
            <small>{st.hint}</small>
          </div>
        ))}
      </div>

      {/* Waiting for your approval: one card per item. */}
      <section>
        <div className="o-sec-title">
          <h2>Waiting for your approval</h2>
          {d.waiting.length > 0 && <span className="o-badge">{d.waiting.length}</span>}
          <span className="rule" />
          {d.waiting.length > 12 && (
            <Link className="o-btn small" href="/manage/approvals">
              All {d.waiting.length}
            </Link>
          )}
        </div>
        {d.waiting.length ? (
          <div className="o-scards wide">
            {d.waiting.slice(0, 12).map((w) => (
              <Link key={w.id} href={w.href} className={`o-scard task${w.urgent ? ' hot' : ''}`}>
                <span className="o-scard-ico" aria-hidden>
                  <Icon name="check" size={14} />
                </span>
                <span className="o-scard-body">
                  <strong>{w.title}</strong>
                  {w.detail && <small>{w.detail}</small>}
                </span>
                {w.urgent ? <span className="o-chip hivis">Needs action</span> : <span className="o-scard-go"><Icon name="right" size={14} /></span>}
              </Link>
            ))}
          </div>
        ) : (
          <div className="o-scard empty">
            <span className="o-scard-ico" aria-hidden>
              <Icon name="check" size={15} />
            </span>
            <span>Nothing waiting for you in {name}. You are up to date.</span>
          </div>
        )}
      </section>

      {/* The portal's pages, one card each, grouped as in its menu. */}
      <section>
        <div className="o-sec-title">
          <h2>Go to</h2>
          <span className="rule" />
        </div>
        <div className="o-scards pages">
          {d.pages.map((p) => (
            <Link key={p.href} href={p.href} className="o-scard page">
              <span className="o-scard-ico" aria-hidden>
                <Icon name={menuIcon(p.label)} size={15} />
              </span>
              <span className="o-scard-body">
                <strong>{p.label}</strong>
                <small>{p.menu ?? name}</small>
              </span>
              {p.badge ? <span className="o-badge">{p.badge}</span> : <span className="o-scard-go"><Icon name="right" size={13} /></span>}
            </Link>
          ))}
        </div>
      </section>

      {/* Recent activity: who did what, one card each. */}
      <section>
        <div className="o-sec-title">
          <h2>Recent activity</h2>
          <span className="rule" />
          <Link className="o-btn small" href="/manage/company/history">
            Full history
          </Link>
        </div>
        {d.changes.length ? (
          <div className="o-scards wide">
            {d.changes.map((c) => (
              <div key={c.id} className="o-scard act">
                <span className="o-scard-ico" aria-hidden>
                  <Icon name={menuIcon(c.label)} size={14} />
                </span>
                <span className="o-scard-body">
                  <strong>{c.label}</strong>
                  <small>
                    {c.who}
                    {c.whoTitle ? ` · ${c.whoTitle}` : ''}
                  </small>
                  {c.details.length > 0 && <em>{c.details.slice(0, 2).join(' · ')}</em>}
                </span>
                <time dateTime={c.at} title={new Date(c.at).toLocaleString('en-GB')}>
                  {ago(c.at)}
                </time>
              </div>
            ))}
          </div>
        ) : (
          <div className="o-scard empty">
            <span className="o-scard-ico" aria-hidden>
              <Icon name="clock" size={15} />
            </span>
            <span>No recorded activity in {name} yet.</span>
          </div>
        )}
      </section>
    </div>
  );
}
