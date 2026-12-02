'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Icon, isIconName, menuIcon } from './Icon';
import { isMenu, type MenuSection, type WorkspaceModule } from './menu';
import { SideMenu } from './SideMenu';

const badgeOf = (sections: MenuSection[]) => sections.reduce((t, s) => t + s.entries.reduce((u, e) => u + (isMenu(e) ? e.items.reduce((v, i) => v + (i.badge ?? 0), 0) : (e.badge ?? 0)), 0), 0);

/** The tile a page belongs to: the longest matching path prefix ("/manage/procurement" beats "/manage"). */
function tileFor(modules: WorkspaceModule[], path: string) {
  let best: { id: string; len: number } | null = null;
  for (const m of modules)
    for (const pre of m.match)
      if ((path === pre || path.startsWith(`${pre}/`)) && pre.length > (best?.len ?? -1)) best = { id: m.id, len: pre.length };
  return best?.id ?? modules[0]?.id;
}

/**
 * Sidebar with a workspace switcher: Home and each portal as tiles at the top; the picked tile's
 * menu below, grouped under headings. The tile of the page you are on is picked by itself;
 * picking another only changes the menu (nothing opens until you choose a page).
 * "Find a page" searches every tile's pages.
 */
export function WorkspaceMenu({ modules }: { modules: WorkspaceModule[] }) {
  const path = usePathname();
  const here = tileFor(modules, path);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [path]);
  const current = modules.find((m) => m.id === (picked ?? here)) ?? modules[0];
  const findIn = useMemo(() => modules.flatMap((m) => m.sections.map((s) => ({ ...s, title: s.title && s.title !== m.label ? `${m.label} · ${s.title}` : m.label }))), [modules]);
  if (!current) return null;
  return (
    <>
      {modules.length > 1 && (
        <div className="o-ws" role="tablist" aria-label="Workspace">
          {modules.map((m) => {
            const badge = badgeOf(m.sections);
            const on = m.id === current.id;
            return (
              <button key={m.id} type="button" role="tab" aria-selected={on} className={`o-ws-tile${on ? ' on' : ''}${m.id === here ? ' here' : ''}`} onClick={() => setPicked(m.id)} title={m.label}>
                <Icon name={isIconName(m.icon) ? m.icon : menuIcon(m.label)} size={17} />
                <span>{m.label}</span>
                {badge > 0 && !on && <i className="o-ws-dot" aria-label={`${badge} waiting`} />}
              </button>
            );
          })}
        </div>
      )}
      {picked && picked !== here && (
        <Link className="o-ws-open" href={current.href}>
          Open {current.label}
          <Icon name="right" size={13} />
        </Link>
      )}
      <SideMenu key={current.id} sections={current.sections} findIn={findIn} />
    </>
  );
}
