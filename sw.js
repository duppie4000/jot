// Keeps the app available offline, and uploads waiting notes when the
// connection returns even if the app is closed (Chrome and Android).
import { openDb, isDirty } from './js/db.js';
import { runSync } from './js/engine.js';

const VERSION = 'da43d98633';
const SHELL = ['./', 'style.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/app.js', 'js/db.js', 'js/engine.js', 'js/github.js', 'js/lines.js', 'js/merge.js', 'js/render.js', 'js/sync.js'];
const CACHE = 'jot-' + VERSION;

self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('jot-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  })());
});
self.addEventListener('sync', e => {
  if (e.tag !== 'upload') return;
  e.waitUntil((async () => {
    const db = await openDb();
    try {
      if (!(await db.all()).some(isDirty)) return;
      const r = await runSync(db);
      if (r.state === 'offline' || r.state === 'busy') throw new Error(r.message); // the browser retries later
    } finally { db.close(); }
  })());
});
