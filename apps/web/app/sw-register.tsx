'use client';
import { useEffect } from 'react';

/**
 * PWA: installable, offline shell. Drafts live in IndexedDB (see MyWeekClient).
 * The worker is registered per deploy (?v=build), so every update installs a fresh worker that
 * drops the previous deploy's saved files. updateViaCache 'none' makes the browser always check
 * the server for a new worker instead of using an HTTP-cached copy.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return;
    const v = encodeURIComponent(process.env.NEXT_PUBLIC_BUILD_ID || 'dev');
    navigator.serviceWorker.register(`/sw.js?v=${v}`, { updateViaCache: 'none' }).catch(() => {});
  }, []);
  return null;
}
