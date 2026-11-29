'use client';

// After a new deploy, a tab opened on the previous version can ask for code files that no
// longer exist ("ChunkLoadError", "Failed to fetch dynamically imported module"). A reload that
// first clears the saved offline files fetches the new version and fixes it. A guard stops
// reload loops on real errors.

const KEY = 'orbit:stale-reload-at';
const STALE = /ChunkLoadError|Loading chunk|Loading CSS chunk|dynamically imported module|Failed to fetch|Importing a module script failed|server action|deployment|Unexpected token '<'/i;

/** True if the error looks like an old tab talking to a new deploy. */
export const looksStale = (err: unknown) => STALE.test(`${(err as Error)?.name ?? ''} ${(err as Error)?.message ?? String(err)}`);

/**
 * Clears the offline files (service worker and its caches) and reloads. Never touches drafts
 * (IndexedDB) or the sign-in cookie, so nothing anyone typed is lost. Used by the
 * "Reload page" buttons, so one click always gets the current version.
 */
export async function repairAndReload() {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // Blocked or unsupported: a plain reload is still the best we can do.
  }
  window.location.reload();
}

/** Repairs and reloads at most once a minute. Returns true when a reload was started. */
export function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // Storage blocked: still reload once; the next error shows the message instead.
  }
  void repairAndReload();
  return true;
}
