'use client';
import { useEffect, useState } from 'react';
import { looksStale, reloadOnce, repairAndReload } from '@/stale-reload';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [reloading, setReloading] = useState(false);
  useEffect(() => {
    // A new version of SteelConnect360 went live while this tab was open: load it.
    if (looksStale(error) && reloadOnce()) setReloading(true);
  }, [error]);
  if (reloading)
    return (
      <div className="o-state">
        <div>
          <div className="o-brand-mark dark" aria-hidden />
          <p>SteelConnect360 was updated. Loading the new version…</p>
        </div>
      </div>
    );
  return (
    <div className="o-state">
      <div>
        <div className="o-brand-mark dark" aria-hidden />
        <h1>Something went wrong</h1>
        <p>Couldn't load this page. Please try again in a few seconds.</p>
        <div className="o-row">
          <button className="o-btn primary" onClick={reset}>
            Try again
          </button>
          <button className="o-btn" onClick={() => void repairAndReload()}>
            Reload page
          </button>
        </div>
        {error.digest && <span className="code">Reference {error.digest}</span>}
      </div>
    </div>
  );
}
