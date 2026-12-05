import Link from 'next/link';

/** One page of a long list (1-based page, clamped to what exists). */
export function pageOf<T>(rows: T[], page: unknown, size = 100) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const at = Math.min(pages, Math.max(1, Math.floor(Number(page)) || 1));
  return { rows: rows.slice((at - 1) * size, at * size), page: at, pages, total: rows.length, size };
}

/** Previous / next links under a long list; keeps the page's other query values. */
export function Pager({ page, pages, total, params, label = 'items' }: { page: number; pages: number; total: number; params?: Record<string, string | undefined>; label?: string }) {
  if (pages <= 1) return null;
  const href = (p: number) => {
    const q = new URLSearchParams(Object.entries({ ...params, page: p > 1 ? String(p) : undefined }).filter((e): e is [string, string] => !!e[1]));
    return `?${q}`;
  };
  return (
    <nav className="o-pager" aria-label="Pages">
      {page > 1 ? (
        <Link className="o-btn small" href={href(page - 1)}>
          Previous
        </Link>
      ) : (
        <span />
      )}
      <span className="faint">
        Page {page} of {pages} · {total} {label}
      </span>
      {page < pages ? (
        <Link className="o-btn small" href={href(page + 1)}>
          Next
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
