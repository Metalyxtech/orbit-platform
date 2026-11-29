// SteelConnect360 service worker: offline shell. Timesheet drafts are kept in IndexedDB by the page
// and synced when the browser is back online, so this worker only caches files.
//
// Safe across deploys:
// - Each deploy registers /sw.js?v=<build>, so a new worker installs and wipes the previous
//   deploy's cache (no old or broken files survive an update).
// - Only good answers are kept (200, same origin, a script/style is never an HTML error page).
//   A 404 or error during a deploy is passed through once and never stored.
// - Pages are always fetched from the network first; the saved copy is used only when offline.
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = `orbit-${VERSION}`;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/icon.svg', '/logo-mark.png', '/manifest.webmanifest']).catch(() => {})));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// The page can ask the worker to forget everything (the "Reload page" button on an error).
self.addEventListener('message', (e) => {
  if (e.data === 'orbit:clear') e.waitUntil(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))));
});

/** Worth keeping: a complete, successful, same-origin answer that is what was asked for. */
function keepable(req, res) {
  if (!res || !res.ok || res.status !== 200 || res.type !== 'basic' || res.redirected) return false;
  const type = res.headers.get('content-type') || '';
  if (req.mode === 'navigate') return type.includes('text/html');
  // A script or style answered with an HTML page is an error page in disguise.
  return !type.includes('text/html');
}

function save(req, res) {
  if (!keepable(req, res)) return;
  const copy = res.clone();
  caches
    .open(CACHE)
    .then((c) => c.put(req, copy))
    .catch(() => {});
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Build files have a unique name per version: the saved copy is used if present.
  if (url.pathname.startsWith('/_next/static/')) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            save(req, res);
            return res;
          }),
      ),
    );
    return;
  }

  // Pages: network first, the saved copy only when offline.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          save(req, res);
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || Response.error())),
    );
  }
});
