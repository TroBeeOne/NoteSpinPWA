// NoteSpin's service worker: keeps every file NoteSpin needs, so it opens and works without a connection, and
// lets a new version in when the page says so (the person chose Reload).
//
// How a new version is noticed: the browser checks this file for changes when NoteSpin opens (and the page asks it
// to once an hour while it's open). The publish workflow (.github/workflows/pages.yml) writes the commit into BUILD
// below, so every push changes this file: the new files are fetched in the background into a cache of their own,
// and the page offers to reload into them. Until then, and offline, the version already here is used.
//
// Every file NoteSpin uses must be in FILES (tools/check-files.mjs checks, and the workflow runs it).

const VERSION = '1.0.1';   // shown in Settings, and in the message offering it: raise it with every change
const BUILD = 'dev';   // the publish workflow replaces 'dev' with the date and commit
const CACHE = `notespin-${VERSION}-${BUILD}`;
// run from a local copy (tools/serve.mjs): the network first, so a change shows on reload; the cache when offline
const DEV = BUILD === 'dev';

const FILES = [
  'index.html',
  'manifest.webmanifest',
  'favicon.ico',
  'LICENSES.txt',
  'css/app.css',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'js/app.js',
  'js/backup.js',
  'js/cardface.js',
  'js/cardview.js',
  'js/crypto.js',
  'js/db.js',
  'js/db-worker.js',
  'js/editor.js',
  'js/icons.js',
  'js/notes.js',
  'js/pwa.js',
  'js/scrollview.js',
  'js/settings.js',
  'js/ui.js',
  'js/views.js',
  'js/wheelview.js',
  'js/vendor/three.core.js',
  'js/vendor/three.module.js',
  'js/vendor/sqlite/sqlite3.mjs',
  'js/vendor/sqlite/sqlite3.wasm',
];

const scopeUrl = path => new URL(path, self.registration.scope).href;

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // past the browser's HTTP cache (GitHub Pages lets it keep files for 10 minutes): this version's own files
    await cache.addAll(FILES.map(f => new Request(scopeUrl(f), {cache: 'reload'})));
    // the very first time there's no older version to wait for
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('notespin-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => {
  if (e.data?.type === 'skipWaiting') self.skipWaiting();
  if (e.data?.type === 'version') e.ports[0]?.postMessage({version: VERSION, build: BUILD});
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !req.url.startsWith(self.registration.scope)) return;
  e.respondWith(respond(req, url));
});

async function respond(req, url) {
  const cache = await caches.open(CACHE);
  // opening NoteSpin (its folder, or index.html, with or without a query): the page
  const page = req.mode === 'navigate' && (url.href.split(/[?#]/)[0] === self.registration.scope || url.pathname.endsWith('/index.html'));
  const key = page ? scopeUrl('index.html') : req;
  if (DEV) {
    try {
      // (a navigation's own request can't be sent again with other options: the page is fetched by its address)
      const res = await fetch(page ? scopeUrl('index.html') : new Request(req, {cache: 'no-store'}), page ? {cache: 'no-store'} : undefined);
      if (res.ok && FILES.some(f => scopeUrl(f) === (page ? scopeUrl('index.html') : url.href.split(/[?#]/)[0]))) cache.put(key, res.clone());
      return res;
    } catch {
      return (await cache.match(key, {ignoreSearch: true})) || Response.error();
    }
  }
  const hit = await cache.match(key, {ignoreSearch: true});
  if (hit) return hit;
  try { return await fetch(req); }
  catch { return page ? (await cache.match(scopeUrl('index.html'))) || Response.error() : Response.error(); }
}
