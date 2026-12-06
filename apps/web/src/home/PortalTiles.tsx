'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon, type IconName } from '@orbit/ui';

// "Your activities": one big box per portal (and Company admin). Tap a box to open it and see
// its small activity boxes underneath; tap again to close. The last open box is remembered.

export type TileActivity = { href: string; label: string; hint: string; badge: number; primary: boolean; icon: IconName };
export type Tile = {
  id: string;
  name: string;
  sub: string;
  icon: IconName;
  color: string;
  status: string;
  tone: 'hot' | 'warm' | 'ok' | 'none';
  waiting: number;
  open?: { href: string; label: string };
  groups: { title: string | null; items: TileActivity[] }[];
};

const KEY = 'orbit.home.tile';

export function PortalTiles({ tiles }: { tiles: Tile[] }) {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved && tiles.some((t) => t.id === saved)) setOpen(saved);
    } catch {
      /* storage blocked: start closed */
    }
  }, [tiles]);
  const toggle = (id: string) => {
    const next = open === id ? null : id;
    setOpen(next);
    // Bring the opened activities into view (the box may be far above them).
    if (next) requestAnimationFrame(() => document.getElementById('o-ptile-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    try {
      if (next) localStorage.setItem(KEY, next);
      else localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  };
  const t = tiles.find((x) => x.id === open);

  return (
    <>
      <div className="o-ptiles">
        {tiles.map((x) => (
          <button
            key={x.id}
            type="button"
            className={`o-ptile ${open === x.id ? 'on' : ''}`}
            style={{ ['--pc' as string]: x.color }}
            aria-expanded={open === x.id}
            aria-controls="o-ptile-panel"
            onClick={() => toggle(x.id)}
          >
            <span className="o-ptile-ico" aria-hidden>
              <Icon name={x.icon} size={22} />
            </span>
            <span className="o-ptile-text">
              <strong>{x.name}</strong>
              <span>{x.sub}</span>
            </span>
            {x.tone !== 'none' && <span className={`o-actboard-status ${x.tone}`}>{x.waiting > 0 ? x.waiting : x.status}</span>}
            <span className="o-ptile-more">
              {x.groups.reduce((n, g) => n + g.items.length, 0)} activities
              <Icon name="down" size={14} />
            </span>
          </button>
        ))}
      </div>

      {t && (
        <section id="o-ptile-panel" className="o-actboard o-ptile-panel" style={{ ['--pc' as string]: t.color }} aria-label={t.name}>
          <header className="o-actboard-head">
            <span className="o-actboard-ico" aria-hidden>
              <Icon name={t.icon} size={20} />
            </span>
            <div className="o-actboard-title">
              <h2>{t.name}</h2>
              <span>{t.sub}</span>
            </div>
            {t.tone !== 'none' && <span className={`o-actboard-status ${t.tone}`}>{t.status}</span>}
            {t.open && (
              <Link className="o-btn small" href={t.open.href}>
                {t.open.label}
              </Link>
            )}
            <button type="button" className="o-btn small" onClick={() => toggle(t.id)}>
              Close
            </button>
          </header>
          {t.groups.map((g, i) => (
            <div key={g.title ?? i} className={g.title ? 'o-actgroup' : undefined}>
              {g.title && <h3>{g.title}</h3>}
              <div className="o-actgrid">
                {g.items.map((a) => (
                  <Link key={a.href} href={a.href} className={`o-act${a.primary ? ' primary' : ''}`}>
                    <span className="o-act-ico" aria-hidden>
                      <Icon name={a.icon} size={17} />
                    </span>
                    <span className="o-act-text">
                      <strong>{a.label}</strong>
                      {a.hint && <small>{a.hint}</small>}
                    </span>
                    {a.badge > 0 && <span className="o-badge">{a.badge}</span>}
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
