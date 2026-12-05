import { Icon } from './Icon';

/**
 * "Download" with Excel and CSV, for a list in the app's export registry (/api/export/<kind>).
 * Plain links: the file comes from the server with the same access rules as the page.
 */
export function DownloadMenu({ kind, href, label = 'Download', items }: { kind?: string; href?: string; label?: string; items?: { kind: string; label: string }[] }) {
  // `href` is a download route outside the registry (e.g. Super Admin); it takes ?format= the same way.
  const lists = items?.map((l) => ({ ...l, url: `/api/export/${l.kind}` })) ?? (href ? [{ kind: href, label: '', url: href }] : kind ? [{ kind, label: '', url: `/api/export/${kind}` }] : []);
  return (
    <details className="o-dlmenu">
      <summary className="o-btn small">
        <Icon name="download" size={13} /> {label}
      </summary>
      <div className="o-dlmenu-pop" role="menu">
        {lists.map((l) => (
          <div key={l.kind} className="o-dlmenu-group">
            {l.label && <span className="o-dlmenu-title">{l.label}</span>}
            <a role="menuitem" href={`${l.url}?format=xlsx`} download>
              Excel (.xlsx)
            </a>
            <a role="menuitem" href={`${l.url}?format=csv`} download>
              CSV
            </a>
          </div>
        ))}
      </div>
    </details>
  );
}
