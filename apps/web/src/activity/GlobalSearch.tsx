'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import type { Hit, HitKind } from './search';

// The GM's and managers' search: a button in the menu (or Ctrl+K / Cmd+K) opens a box. Results
// come as you type, grouped into people and projects; arrow keys and Enter open one.

const GROUP: Record<HitKind, string> = {
  person: 'People',
  project: 'Projects',
  job: 'Jobs (Sales)',
  wo: 'Work orders',
  pr: 'Purchases',
};
const ORDER: HitKind[] = ['person', 'project', 'job', 'wo', 'pr'];

export function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => box.current?.focus(), 0);
  }, [open]);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setHits([]);
      setError('');
      return;
    }
    const n = ++seq.current;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}`);
        const body = (await res.json()) as { hits?: Hit[]; error?: string };
        if (n !== seq.current) return;
        setHits(body.hits ?? []);
        setError(body.error ?? '');
        setActive(0);
      } catch {
        if (n === seq.current) setError('Search is not available right now');
      } finally {
        if (n === seq.current) setBusy(false);
      }
    }, 160);
    return () => clearTimeout(t);
  }, [q]);

  const ordered = ORDER.flatMap((k) => hits.filter((h) => h.kind === k));
  const go = (h: Hit | undefined) => {
    if (!h) return;
    setOpen(false);
    setQ('');
    router.push(h.href);
  };
  const all = () => {
    setOpen(false);
    router.push(`/manage/search?q=${encodeURIComponent(q.trim())}`);
  };

  return (
    <>
      <button type="button" className="o-gsearch-btn" onClick={() => setOpen(true)} title="Search people and projects (Ctrl+K)">
        <span aria-hidden>⌕</span>
        <span>Search people and projects</span>
        <kbd>Ctrl K</kbd>
      </button>
      {open &&
        createPortal(
          <div className="o-gsearch" role="dialog" aria-modal="true" aria-label="Search people and projects" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
            <div className="o-gsearch-panel">
              <input
                ref={box}
                className="o-gsearch-input"
                type="search"
                value={q}
                placeholder="Type a name, project, work order or PR number"
                aria-label="Search"
                aria-controls="o-gsearch-list"
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setOpen(false);
                  else if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(a + 1, ordered.length - 1)));
                  else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
                  else if (e.key === 'Enter') ordered.length ? go(ordered[active]) : q.trim() && all();
                }}
              />
              <div id="o-gsearch-list" className="o-gsearch-list" role="listbox">
                {!q.trim() && <p className="muted o-gsearch-note">Start typing: the first letters are enough, and similar spellings are found too.</p>}
                {error && <p className="o-gsearch-note bad">{error}</p>}
                {q.trim() && !busy && !error && !ordered.length && <p className="muted o-gsearch-note">Nothing matches “{q.trim()}”.</p>}
                {ORDER.filter((k) => hits.some((h) => h.kind === k)).map((k) => (
                  <div key={k}>
                    <div className="o-gsearch-group">{GROUP[k]}</div>
                    {hits
                      .filter((h) => h.kind === k)
                      .map((h) => {
                        const i = ordered.indexOf(h);
                        return (
                          <button
                            key={`${h.kind}-${h.id}`}
                            type="button"
                            role="option"
                            aria-selected={i === active}
                            className={`o-gsearch-hit${i === active ? ' on' : ''}`}
                            onMouseEnter={() => setActive(i)}
                            onClick={() => go(h)}
                          >
                            <strong>{h.title}</strong>
                            <span className="muted">{h.sub}</span>
                          </button>
                        );
                      })}
                  </div>
                ))}
              </div>
              {q.trim() && (
                <button type="button" className="o-gsearch-all" onClick={all}>
                  See all results for “{q.trim()}”
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
